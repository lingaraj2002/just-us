import { accessSettings, useCloud } from '@/lib/access';

export const dynamic = 'force-dynamic';

// Expose readiness only. No secrets or user data.
export async function GET() {
  const headers = { 'Cache-Control': 'no-store' };
  if (accessSettings().error) return new Response(null, { status: 503, headers });
  try {
    const storage = useCloud() ? await import('@/lib/cloud') : await import('@/lib/store');
    await storage.checkStorage();
    return new Response(null, { status: 204, headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
