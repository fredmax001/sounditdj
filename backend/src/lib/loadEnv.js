import path from 'path'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const envPath = path.resolve(__dirname, '../../.env')

try {
  if (typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envPath)
  }
} catch (error) {
  if (error?.code !== 'ENOENT') {
    console.warn(`Failed to load environment file at ${envPath}:`, error.message)
  }
}
