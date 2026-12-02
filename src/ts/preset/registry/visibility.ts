import type { RegistryProfileStatus } from '../types'

export type ProfileVisibilityLevel = 'all' | 'hideDeprecated'

export function isProfileVisible(
    status: RegistryProfileStatus | undefined,
    level: ProfileVisibilityLevel | undefined,
): boolean {
    const s = status ?? 'current'
    switch (level) {
        case 'hideDeprecated':
            return s !== 'deprecated'
        default:
            return true
    }
}
