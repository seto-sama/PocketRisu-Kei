import { Packr, Unpackr } from 'msgpackr';
import { createMessagePackEncoder } from '../../shared/messagePack.mjs';

export const encode = createMessagePackEncoder(Packr);
export const unpackr = new Unpackr({ useRecords: false, int64AsType: 'number' });
export { decode } from 'msgpackr';
