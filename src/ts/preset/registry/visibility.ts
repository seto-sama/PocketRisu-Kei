import type { RegistryProfileStatus } from '../types'

export type ProfileVisibilityLevel = 'all' | 'hideDeprecated'

export function isProfileVisible(
  status: RegistryProfileStatus | undefined,
  level: ProfileVisibilityLevel | undefined,
): boolean {
  return level !== 'hideDeprecated' || status !== 'deprecated'
}
