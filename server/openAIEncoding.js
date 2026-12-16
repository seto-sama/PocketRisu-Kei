import { get_encoding } from '@dqbd/tiktoken';

let o200k;

export function getO200kEncoding() {
    return o200k ??= get_encoding('o200k_base');
}
