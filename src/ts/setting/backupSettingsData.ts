import type { SettingContext, SettingMeta } from './types'

const scheduleOn = ({ target }: SettingContext) => !!(target as { scheduleEnabled?: boolean })?.scheduleEnabled

export const backupScheduleItems: SettingMeta[] = [
  { id: 'backup.now', labelKey: 'backupCreateNow' },
  { id: 'backup.bootReminder', labelKey: 'backupBootReminder', helpKey: 'bootBackupReminder' },
  { id: 'backup.schedule', labelKey: 'backupScheduleEnabled', helpKey: 'autoBackupSchedule' },
  { id: 'backup.serverDays', labelKey: 'backupScheduleServer', condition: scheduleOn },
  { id: 'backup.snapshotDays', labelKey: 'backupScheduleSnapshot', condition: scheduleOn },
]

export const backupActions = {
  download: { id: 'backup.download', labelKey: 'backupLocalDownload', helpKey: 'backupLocalDownloadDesc' },
  partialDownload: {
    id: 'backup.partialDownload',
    labelKey: 'savePartialLocalBackup',
    helpKey: 'migrationPartialBackupDesc',
  },
  restore: { id: 'backup.restore', labelKey: 'loadBackupLocal', helpKey: 'backupLocalRestoreDesc' },
  settingsOnly: {
    id: 'backup.settingsOnly',
    labelKey: 'backupSettingsOnly',
    helpKey: 'backupSettingsOnlyDesc',
    keywords: ['settings export', 'settings backup', '설정 내보내기', '설정 백업'],
  },
  upstreamExport: {
    id: 'backup.upstreamExport',
    labelKey: 'saveBackupForUpstream',
    helpKey: 'migrationUpstreamExportDesc',
  },
  upstreamRestore: {
    id: 'backup.upstreamRestore',
    labelKey: 'migrationLoadUpstreamBackup',
    helpKey: 'migrationUpstreamRestoreDesc',
  },
  dataset: { id: 'backup.dataset', labelKey: 'exportAsDataset', helpKey: 'migrationDatasetExportDesc' },
} satisfies Record<string, SettingMeta>
