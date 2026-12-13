/// <reference types="wicg-file-system-access" />

type DeepPartial<T> = {
  [P in keyof T]?: T[P] extends (...args: never[]) => unknown ? T[P]
    : T[P] extends object ? DeepPartial<T[P]> : T[P]
}
