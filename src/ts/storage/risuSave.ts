import { importPromptPresetSelection } from '../../../shared/promptPresetSelection.mjs'
import { Unpackr } from "msgpackr/index-no-eval";
import type { Database } from "./database.svelte";
const unpackr = new Unpackr({
    int64AsType: 'number',
    useRecords:false
})

const magicHeader = new Uint8Array([0, 82, 73, 83, 85, 83, 65, 86, 69, 0, 7]); 
const magicCompressedHeader = new Uint8Array([0, 82, 73, 83, 85, 83, 65, 86, 69, 0, 8]);
const magicStreamCompressedHeader = new Uint8Array([0, 82, 73, 83, 85, 83, 65, 86, 69, 0, 9]);
const magicRisuSaveHeader = new TextEncoder().encode("RISUSAVE\0");

export async function decodeRisuSave(data:Uint8Array){
    return importPromptPresetSelection(await decodeRisuSaveInternal(data))
}

async function decodeRisuSaveInternal(data:Uint8Array){
    let header: ReturnType<typeof checkHeader> = false
    try {
        header = checkHeader(data)
        switch(header){
            case "compressed":
                return await decodeSaveFile(data)
            case "raw":
                data = data.slice(magicHeader.length)
                return unpackr.decode(data)
            case "stream":
                return await decodeSaveFile(data)
            case "risusave":{
                return await decodeSaveFile(data)
            }
        }
        return unpackr.decode(data)
    }
    catch (error) {
        if(header === 'compressed' || header === 'stream' || header === 'risusave') throw error
        console.error('Error decoding RisuSave data:', error);
        try {
            const risuSaveHeader = new TextEncoder().encode("\u0000\u0000RISU")
            const realData = data.subarray(risuSaveHeader.length)
            const dec = unpackr.decode(realData)
            return dec   
        } catch (error) {
            return await decodeSaveFile(data)
        }
    }
}

async function decodeSaveFile(data:Uint8Array):Promise<Database>{
    const { forageStorage } = await import('./autoStorage')
    return await forageStorage.decodeFile('save', data) as Database
}

function checkHeader(data: Uint8Array) {

    let header:'none'|'compressed'|'raw'|'stream'|'risusave' = 'raw'

    if (data.length < magicHeader.length) {
      return false;
    }
  
    for (let i = 0; i < magicHeader.length; i++) {
      if (data[i] !== magicHeader[i]) {
        header = 'none'
        break
      }
    }

    if(header === 'none'){
        header = 'compressed'
        for (let i = 0; i < magicCompressedHeader.length; i++) {
            if (data[i] !== magicCompressedHeader[i]) {
                header = 'none'
                break
            }
        }
    }

    if(header === 'none'){
        header = 'stream'
        for (let i = 0; i < magicStreamCompressedHeader.length; i++) {
            if (data[i] !== magicStreamCompressedHeader[i]) {
                header = 'none'
                break
            }
        }
    }

    if(header === 'none'){
        header = 'risusave'
        for (let i = 0; i < magicRisuSaveHeader.length; i++) {
            if (data[i] !== magicRisuSaveHeader[i]) {
                header = 'none'
                break
            }
        }
    }

    return header;
}
