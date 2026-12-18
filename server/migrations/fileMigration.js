import fs from 'node:fs'
import path from 'node:path'

const withSidecars = filename => [filename, `${filename}-wal`, `${filename}-shm`]

// Every step can be interrupted: until the marker exists a restart rebuilds from the sources, after it only cleans up.
export function runFileMigration({ saveDir, name, sources, targets, build }) {
  const tmp = path.join(saveDir, 'migration', name)
  const installed = path.join(saveDir, 'migration', `${name}.installed`)
  if (!fs.existsSync(installed)) {
    fs.rmSync(tmp, { recursive: true, force: true })
    fs.mkdirSync(tmp, { recursive: true })
    build(tmp)
    for (const filename of targets) {
      for (const file of withSidecars(filename)) fs.rmSync(path.join(saveDir, file), { force: true })
      fs.renameSync(path.join(tmp, filename), path.join(saveDir, filename))
    }
    fs.writeFileSync(installed, '')
  }
  for (const file of sources.flatMap(withSidecars)) fs.rmSync(path.join(saveDir, file), { force: true })
  fs.rmSync(tmp, { recursive: true, force: true })
  fs.rmSync(installed, { force: true })
}
