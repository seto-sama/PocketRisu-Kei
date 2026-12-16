import { executeRevenantLua } from './luaExecutor.js';
import { mergeStageMutations, UI_EFFECTS_ACTION } from './postprocessSteps.js';
import { findLastActiveResponseIndex } from '../../src/ts/storage/messageContent.ts';
import { resolveReplayAction } from './replayAction.js';

import { runRevenantOutputTransform } from '../../src/ts/process/revenant/postprocess/postprocess.ts';
import { buildRerollSwipeMetadata } from '../../src/ts/process/revenant/recovery/chatGenerationTarget.ts';

function outputLuaScripts(recipe) {
    return [
        ...(recipe.character?.triggerscript || []),
        ...(recipe.moduleTriggers || []),
    ].flatMap((trigger, triggerIndex) => {
        const effect = trigger?.effect?.[0];
        return effect?.type === 'triggerlua' && typeof effect.code === 'string'
            ? [{ code: effect.code, triggerIndex }]
            : [];
    });
}

function createGeneratedMessage(job, recipe, text, current = {}) {
    const message = {
        ...structuredClone(current),
        role: 'char',
        data: text,
        saying: recipe.character.chaId,
        time: job.completedAt || job.updatedAt || Date.now(),
        generationInfo: job.generationInfo,
        promptInfo: job.promptInfo,
        chatId: recipe.messageChatId,
    };
    if (Array.isArray(message.swipes) && Number.isInteger(message.swipeId)) {
        message.swipeMetadata = Array.isArray(message.swipeMetadata)
            ? structuredClone(message.swipeMetadata.slice(0, message.swipes.length))
            : [];
        while (message.swipeMetadata.length < message.swipes.length) {
            message.swipeMetadata.push({});
        }
        const metadata = message.swipeMetadata[message.swipeId];
        metadata.chatId = recipe.messageChatId;
        metadata.time = message.time;
        metadata.generationInfo = structuredClone(job.generationInfo);
        metadata.promptInfo = structuredClone(job.promptInfo);
    }
    delete message.isRecovering;
    delete message.recoveryDisplayData;
    return message;
}

function applyGeneratedMessage(chat, recipe, job, text) {
    const result = { ...chat, message: chat.message.slice() };
    const snapshot = recipe.rerollSnapshot;
    let targetIndex = result.message.findIndex(message => message?.chatId === recipe.messageChatId);

    if (snapshot) {
        const previousSwipes = Array.isArray(snapshot.targetMessage?.swipes)
            ? [...snapshot.targetMessage.swipes]
            : [snapshot.targetMessage?.data ?? ''];
        const current = targetIndex >= 0
            ? result.message[targetIndex]
            : snapshot.targetMessage;
        const message = createGeneratedMessage(job, recipe, text, {
            ...current,
            swipes: [...previousSwipes, text],
            swipeId: previousSwipes.length,
            swipeMetadata: targetIndex >= 0 && Array.isArray(current.swipeMetadata)
                ? current.swipeMetadata
                : buildRerollSwipeMetadata(snapshot.targetMessage, { chatId: recipe.messageChatId }),
        });
        const insertAt = targetIndex >= 0 ? targetIndex : Math.max(0, snapshot.targetIndex);
        result.message.splice(
            insertAt,
            Math.max(0, result.message.length - insertAt),
            message,
            ...structuredClone(snapshot.trailingMessages || []),
        );
    }
    else {
        const current = targetIndex >= 0 ? result.message[targetIndex] : undefined;
        const message = createGeneratedMessage(job, recipe, text, current);
        if (targetIndex >= 0) result.message[targetIndex] = message;
        else result.message.push(message);
    }
    result.isStreaming = false;
    return result;
}

// Stage mutations replace character and database fields. Lua, regex and triggers clone the chat they edit.
function stageRecipe(recipe, mutations) {
    return {
        ...recipe,
        character: { ...recipe.character, ...mutations?.character },
        database: { ...recipe.database, ...mutations?.database },
    };
}

async function runRevenantOutputStage(options) {
    const recipe = stageRecipe(options.recipe);
    const responses = options.responses || {};
    let text = options.text;
    let chat = recipe.chat;
    const foregroundEffects = [];
    const errors = [];
    const mutations = {};

    const outcome = (status, result) => ({
        status, foregroundEffects, errors, ...result,
        ...(Object.keys(mutations).length ? { mutations } : {}),
    });

    for (const script of outputLuaScripts(recipe)) {
        try {
            const result = await executeRevenantLua({
                code: script.code,
                mode: 'editOutput',
                data: text,
                recipe,
                chat,
                responses,
                lowLevelAccess: false,
                meta: { index: recipe.messageChatId },
                actionNamespace: `edit-output.${script.triggerIndex}`,
            });
            foregroundEffects.push(...result.foregroundEffects);
            mergeStageMutations(mutations, result.mutations, recipe);
            if (result.status === 'waiting_client') {
                return outcome('waiting_client', { action: result.action });
            }
            text = result.data;
            chat = result.chat;
        }
        catch (error) {
            errors.push(error instanceof Error ? error.message : String(error));
        }
    }

    // Plugin edit handlers live only in the browser; same slot as processScriptFull.
    if (recipe.pluginEditOutput) {
        const plugin = resolveReplayAction(responses, 'edit-output.plugin', 'plugin.edit-output', { text });
        if (!plugin.available) return outcome('waiting_client', { action: plugin.action });
        if (typeof plugin.value === 'string') text = plugin.value;
    }

    const transformed = await options.transformOutput(text, recipe, chat);
    errors.push(...transformed.errors);
    chat = applyGeneratedMessage(transformed.chat, recipe, options.job, transformed.text);
    return outcome('completed', { text: transformed.text, chat });
}

function runForegroundStage(database, output, trigger, responses) {
    const { chat } = trigger;
    const effects = [...(output.foregroundEffects ?? []), ...(trigger.foregroundEffects ?? [])];
    const text = chat.message[findLastActiveResponseIndex(chat.message)]?.data;
    if (text && database?.notification) effects.push({ kind: 'notification', text });
    if (text && database?.ttsEnabled && database.ttsAutoSpeech) effects.push({ kind: 'tts', text });
    if (trigger.resend === true) effects.push({ kind: 'chat.resend' });

    const { available, action, value } = resolveReplayAction(responses, UI_EFFECTS_ACTION, 'ui.effects', { effects, chat });
    if (effects.length && !available) return { status: 'waiting_client', action };
    return {
        status: 'completed',
        chat: value?.chat?.id === chat.id && Array.isArray(value.chat.message) ? value.chat : chat,
        foregroundEffects: effects,
        ...(available ? { responses: { [UI_EFFECTS_ACTION]: true } } : {}),
    };
}

export { executeRevenantOutputTriggers as runRevenantTriggerStage } from './triggerExecutor.js';
export { applyGeneratedMessage, runRevenantOutputStage, runRevenantOutputTransform, runForegroundStage, stageRecipe };
