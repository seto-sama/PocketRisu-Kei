export interface BackupSchedule {
    enabled: boolean
    serverDays: number
    snapshotDays: number
}

export interface BackupPathInfo {
    path: string
    default: string
    isDefault: boolean
}

// Cached so the backup tab's first paint isn't empty.
export const lastBackupSettings: {
    bootReminder?: boolean
    schedule?: BackupSchedule
    path?: BackupPathInfo
} = {}
