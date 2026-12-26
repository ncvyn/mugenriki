import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { createAuth } from '@/auth'

export const ALL: APIRoute = ({ request }) => createAuth(env).handler(request)
