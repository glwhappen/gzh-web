import '@testing-library/jest-dom'
import { vi } from 'vitest'

// Mock Next.js modules
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
  notFound: vi.fn(),
}))

// Mock environment variables for tests
process.env.COZE_WORKSPACE_PATH = '/workspace/projects'
process.env.DEPLOY_RUN_PORT = '5000'
process.env.COZE_PROJECT_DOMAIN_DEFAULT = 'http://localhost:5000'
