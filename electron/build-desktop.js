const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')

const electronDir = __dirname
const projectDir = path.resolve(electronDir, '..')
const frontendDir = path.join(projectDir, 'frontend')
const selected = process.argv[2] || process.platform
const platformArgs = { darwin: '--mac', win32: '--win', linux: '--linux' }
const selectedPlatform = selected === 'dir'
  ? process.platform
  : selected === 'mac' ? 'darwin' : selected === 'win' ? 'win32' : selected

if (!platformArgs[selectedPlatform]) {
  console.error(`Unsupported desktop build target: ${selected}`)
  process.exit(2)
}
if (selectedPlatform !== process.platform) {
  console.error('Build the bridge on the same OS that you are packaging. Cross-platform bridge binaries are not supported.')
  process.exit(2)
}

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status || 1)
}

try {
  const localBuildCache = path.join(electronDir, 'rekordbox-bridge', '.build', 'electron-cache')
  process.env.ELECTRON_CACHE = localBuildCache
  process.env.ELECTRON_BUILDER_CACHE = localBuildCache
  run('npm', ['run', 'build'], frontendDir)
  const source = path.join(frontendDir, 'dist')
  const destination = path.join(electronDir, 'frontend-dist')
  fs.rmSync(destination, { recursive: true, force: true })
  fs.cpSync(source, destination, { recursive: true })

  const python = process.platform === 'win32' ? 'py' : 'python3'
  const pythonProbeArgs = process.platform === 'win32' ? ['-3', '-c', 'import platform; print(platform.machine())'] : ['-c', 'import platform; print(platform.machine())']
  const pythonProbe = spawnSync(python, pythonProbeArgs, { cwd: electronDir, encoding: 'utf8', shell: process.platform === 'win32' })
  const pythonArch = ({ x86_64: 'x64', AMD64: 'x64', arm64: 'arm64', aarch64: 'arm64' })[(pythonProbe.stdout || '').trim()]
  if (pythonProbe.status !== 0 || pythonArch !== process.arch) {
    console.error(`Python architecture (${pythonArch || 'unknown'}) must match Electron architecture (${process.arch}) to package the bridge.`)
    process.exit(2)
  }
  const pythonArgs = process.platform === 'win32' ? ['-3', 'rekordbox-bridge/build.py'] : ['rekordbox-bridge/build.py']
  run(python, pythonArgs, electronDir)

  const builderArgs = [platformArgs[selectedPlatform], `--${process.arch}`]
  if (selected === 'dir') builderArgs.unshift('--dir')
  const builderConfig = require('./package.json').build
  if (selectedPlatform === 'darwin' && Array.isArray(builderConfig.mac?.target)) {
    builderConfig.mac.target = builderConfig.mac.target.map((target) => ({ ...target, arch: [process.arch] }))
  }
  const configDir = path.join(electronDir, 'rekordbox-bridge', '.build')
  fs.mkdirSync(configDir, { recursive: true })
  const configPath = path.join(configDir, 'electron-builder-config.json')
  fs.writeFileSync(configPath, JSON.stringify(builderConfig, null, 2))
  builderArgs.push('--config', configPath)
  run('npx', ['electron-builder', ...builderArgs], electronDir)
} catch (error) {
  console.error(error.message)
  process.exit(1)
}
