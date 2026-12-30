import { sql } from 'drizzle-orm';
import { getDb } from '#lib/server/db/app.ts';

export async function GET(): Promise<Response> {
	try {
		await getDb().execute(sql`select 1`);
		return new Response('ok');
	} catch {
		return new Response('unavailable', { status: 503 });
	}
}
