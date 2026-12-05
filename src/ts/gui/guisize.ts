import { getDatabase } from "../storage/database.svelte";

export function updateGuisize(){
    const root = document.querySelector(':root') as HTMLElement;
    if(!root){
        return
    }
    root.style.setProperty('--sidebar-size', (24 + (4 * getDatabase().sideBarSize)) + 'rem')
}
