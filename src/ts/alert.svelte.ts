import { toast, type ExternalToast } from "svelte-sonner"
import type { Component } from 'svelte'
import { language } from "../lang"
import type { MessageGenerationInfo } from "./storage/database.svelte"
import { pocketKeiVer } from "./version"
import { addLog } from "./log"
import { PRODUCT_NAME } from "./branding"
import { nativeConsoleError } from "./log-capture"
import type { ButtonVariant } from "../lib/UI/components/Button.types"
import IconButton from '../lib/UI/components/IconButton.svelte'

export interface AlertAction {
    label: string
    variant?: ButtonVariant
}

export interface AlertSelectOptions {
    display?: string
    /** Defaults to true. Disable only when the caller cannot safely handle cancellation. */
    closeOnOutsideClick?: boolean
}

export interface alertData{
    type: 'error'|'normal'|'none'|'wait'
            |'input'|'markdown'|'select'
            |'cardexport'|'requestdata'|'addchar'|'selectModule'
            |'progress',
    msg: string,
    title?: string,
    progress?: number,
    progressDetail?: string,
    submsg?: string
    datalist?: [string, string][],
    stackTrace?: string;
    defaultValue?: string
    hideText?: boolean
    hideConfirm?: boolean
    closeOnOutsideClick?: boolean
}

export interface NotifyOptions {
    description?: string
    id?: string
    action?: { label: string; icon?: Component; onClick: () => void }
    duration?: number
    source?: string
    log?: boolean
}

function toastOptions(opts: NotifyOptions): ExternalToast {
    const { description, id, action, duration } = opts
    return {
        description,
        id,
        duration,
        action: action?.icon ? (internals) => IconButton(internals, {
            icon: action.icon,
            title: action.label,
            onclick: action.onClick,
            className: 'ml-auto text-current',
        }) : action,
    }
}

export const requestDiagnosticsTabs = {
    overview: 0,
    prompt: 1,
    requestLog: 2,
} as const
export type RequestDiagnosticsTab = typeof requestDiagnosticsTabs[keyof typeof requestDiagnosticsTabs]

export type AlertGenerationInfo = {
    genInfo: MessageGenerationInfo,
    idx: number,
    initialTab?: RequestDiagnosticsTab
}

type ConfirmationContent =
    | { kind: 'confirm'; message: string; description?: string }
    | { kind: 'multi'; message: string; description?: string; actions: AlertAction[] }
    | { kind: 'terms' }

type ConfirmationDialog = ConfirmationContent & {
    id: symbol
    complete: (result: boolean | number) => void
}


function requestConfirmation(content: ConfirmationContent): Promise<boolean | number> {
    return new Promise(resolve => {
        const id = Symbol('confirmation')
        const dialog: ConfirmationDialog = {
            ...content,
            id,
            complete(result) {
                confirmations = confirmations.filter(dialog => dialog.id !== id)
                resolve(result)
            },
        }
        confirmations = [...confirmations, dialog]
    })
}

const RISU_TOS_STORAGE_KEY = 'risuTosRevision'
const RISU_TOS_REVISION = '2026-04-11'

function readRisuTosAccepted(): boolean {
    try {
        return localStorage.getItem(RISU_TOS_STORAGE_KEY) === RISU_TOS_REVISION
    } catch {
        return false
    }
}

let current = $state.raw<alertData>({ type: 'none', msg: 'n' })
let confirmations = $state.raw<ConfirmationDialog[]>([])
let generationInfo = $state.raw<AlertGenerationInfo | null>(null)
let tosAccepted = $state(readRisuTosAccepted())
let closeWaiters: ((msg: string) => void)[] = []

export const alertState = {
    get current() { return current },
    get confirmations() { return confirmations },
    get generationInfo() { return generationInfo },
    get tosAccepted() { return tosAccepted },
}

export function setAlert(data: alertData) {
    current = data
    if (data.type !== 'none') return
    const waiters = closeWaiters
    closeWaiters = []
    // The closing payload carries the user's answer; hand it over before a follow-up alert can replace it.
    for (const resolve of waiters) resolve(data.msg)
}

/** Resolves with the closing alert's `msg` once the current alert is dismissed. */
export function waitAlert(): Promise<string> {
    if (current.type === 'none') return Promise.resolve(current.msg)
    return new Promise(resolve => closeWaiters.push(resolve))
}

function requestAlert(data: alertData): Promise<string> {
    setAlert(data)
    return waitAlert()
}

function normalizeErrorMessage(msg: unknown): { message: string; stack?: string } {
    if (typeof msg === 'string') return { message: msg }
    try {
        if (msg instanceof Error) {
            return { message: msg.message || String(msg), stack: msg.stack }
        }
        if (msg && typeof msg === 'object') {
            const errorLike = msg as { message?: unknown; stack?: unknown }
            const stack = typeof errorLike.stack === 'string' ? errorLike.stack : undefined
            const messageField = typeof errorLike.message === 'string' ? errorLike.message : ''
            const message = messageField || (JSON.stringify(msg) ?? String(msg))
            return { message, stack }
        }
        return { message: JSON.stringify(msg) ?? String(msg) }
    } catch {
        return { message: String(msg) }
    }
}

export function alertError(msg: unknown) {
    // Avoid logging the same error through both console capture and addLog.
    nativeConsoleError(`[${PRODUCT_NAME} v${pocketKeiVer}]`, msg)
    let { message: errorMessage, stack: stackTrace } = normalizeErrorMessage(msg)
    errorMessage = errorMessage.trim()
    if (!errorMessage) {
        errorMessage = 'Unknown error'
    }

    if(errorMessage === '{}'){
        return
    }

    let submsg = ''

    if(errorMessage.includes('Failed to fetch') || errorMessage.includes("NetworkError when attempting to fetch resource.")){
        submsg = language.errors.networkFetch
    }

    addLog({
        level: 'error',
        message: errorMessage,
        description: stackTrace,
        source: 'blocking-alert',
    })

    setAlert({
        'type': 'error',
        'msg': errorMessage,
        'submsg': submsg,
        'stackTrace': stackTrace
    })
}

export function alertNormal(msg:string){
    setAlert({
        'type': 'normal',
        'msg': msg
    })
}

export async function alertNormalWait(msg:string){
    alertNormal(msg)
    await waitAlert()
}

export function alertAddCharacter() {
    return requestAlert({ type: 'addchar', msg: language.addCharacter })
}

/** Returns the selected option index as a string, or "-1" when dismissed. */
export function alertSelect(msg:string[], options?:string|AlertSelectOptions){
    const display = typeof options === 'string' ? options : options?.display
    const closeOnOutsideClick = typeof options === 'string'
        ? true
        : options?.closeOnOutsideClick ?? true
    const message = display !== undefined ? `__DISPLAY__${display}||${msg.join('||')}` : msg.join('||')
    return requestAlert({ type: 'select', msg: message, closeOnOutsideClick })
}

export function alertMd(msg:string, options: { closeOnly?: boolean } = {}){
    setAlert({
        'type': 'markdown',
        'msg': msg,
        hideConfirm: options.closeOnly,
    })
}

export function doingAlert(){
    return confirmations.length > 0 ||
        (current.type !== 'none' && current.type !== 'wait')
}

// Finish progress feedback without dismissing dialogs awaiting user input.
function clearTransitionalAlert() {
    if (current.type === 'wait' || current.type === 'progress') {
        setAlert({ type: 'none', msg: '' })
    }
}

function notify(type: 'error' | 'warning' | 'info' | 'success', msg: unknown, opts?: NotifyOptions) {
    clearTransitionalAlert()
    const { message, stack } = normalizeErrorMessage(msg)
    const description = opts?.description ?? ((type === 'error' || type === 'warning') ? stack : undefined)
    if (type !== 'success' && opts?.log !== false) {
        addLog({ level: type, message, description, source: opts?.source })
    }
    toast[type](message, toastOptions({ ...opts, description }))
}

export function notifyError(msg: unknown, opts?: NotifyOptions) {
    notify('error', msg, opts)
}

export function notifyWarning(msg: unknown, opts?: NotifyOptions) {
    notify('warning', msg, opts)
}

export function notifyInfo(msg: unknown, opts?: NotifyOptions) {
    notify('info', msg, opts)
}

export function notifySuccess(msg: unknown, opts?: Pick<NotifyOptions, 'description' | 'id' | 'action' | 'duration'>) {
    notify('success', msg, opts)
}

export interface AlertProgressOptions {
    title?: string
    /** Shown before the percentage, e.g. a byte count or "3 / 10". */
    detail?: string
}

/** `percent` may be raw; the progress dialog clamps it to 0–100 and floors the label. */
export function alertProgress(msg: string, percent: number, options: AlertProgressOptions = {}) {
    setAlert({
        type: 'progress',
        msg,
        progress: percent,
        title: options.title,
        progressDetail: options.detail,
    })
}

export function alertWait(msg:string, title?:string){
    setAlert({
        'type': 'wait',
        'msg': msg,
        title,
    })

}


export function alertClear(){
    setAlert({
        'type': 'none',
        'msg': ''
    })
}

export async function alertConfirm(msg:string, description?:string){
    return await requestConfirmation({ kind: 'confirm', message: msg, description }) === true
}

export async function alertConfirmMulti(prompt:string, actions:(string | AlertAction)[], description?:string){
    const normalized: AlertAction[] = actions.map(a =>
        typeof a === 'string' ? { label: a, variant: 'default' } : a
    )
    const result = await requestConfirmation({ kind: 'multi', message: prompt, description, actions: normalized })
    return typeof result === 'number' ? result : -1
}

export async function alertCardExport(type:string = ''){
    const raw = await requestAlert({ type: 'cardexport', msg: '', submsg: type })
    if (!raw) {
        return { type: 'cancel', type2: '' }
    }

    try {
        const parsed = JSON.parse(raw) as { type?: unknown, type2?: unknown }
        if (typeof parsed.type === 'string' && typeof parsed.type2 === 'string') {
            return { type: parsed.type, type2: parsed.type2 }
        }
    } catch {
    }

    return { type: 'cancel', type2: '' }
}

export async function alertTOS(): Promise<boolean> {
    if (tosAccepted) return true
    const accepted = await requestConfirmation({ kind: 'terms' }) === true
    if (accepted) {
        try {
            localStorage.setItem(RISU_TOS_STORAGE_KEY, RISU_TOS_REVISION)
        } catch {}
        tosAccepted = true
    }
    return accepted
}

export function alertInput(msg:string, datalist?:[string, string][], defaultValue?:string) {
    return requestAlert({ type: 'input', msg, datalist: datalist ?? [], defaultValue: defaultValue ?? '' })
}

/** Masked text prompt; resolves to '' when cancelled. */
export function alertPassword(msg:string) {
    return requestAlert({ type: 'input', msg, datalist: [], hideText: true })
}

export function alertModuleSelect(){
    return requestAlert({ type: 'selectModule', msg: '' })
}

export function alertRequestData(info:AlertGenerationInfo){
    generationInfo = info
    setAlert({
        'type': 'requestdata',
        'msg': info.genInfo.generationId ?? 'none'
    })
}
