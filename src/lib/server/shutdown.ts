/**
 * `server.close()` waits for every connection that isn't idle, and Node counts one that has not
 * yet sent a whole request as busy. Browsers open such spare connections, so stopping the app
 * could hang until adapter-node cut them off 30 seconds later, or the container was killed.
 *
 * The server itself is out of reach from here, so connections are followed as Node reports them.
 */
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import type { Socket } from 'node:net';

export function watchConnections(): { dropWaiting(): void; stop(): void } {
	/** How many requests each open connection has under way. */
	const open = new Map<Socket, number>();
	const add = (socket: Socket, requests: number) => {
		const known = open.get(socket);
		if (known === undefined) socket.once('close', () => open.delete(socket));
		open.set(socket, (known ?? 0) + requests);
	};
	let stopping = false;
	/**
	 * Once stopping, a kept connection has nothing more to wait for after its last response. Left
	 * alone it stays for as long as the server keeps one, and holds up the exit.
	 */
	const finished = (socket: Socket) => {
		add(socket, -1);
		// After Node has moved on to any response queued behind this one.
		if (stopping) {
			setImmediate(() => {
				if ((open.get(socket) ?? 1) <= 0) socket.end(() => socket.destroy());
			});
		}
	};
	const listeners = {
		'net.server.socket': (message: unknown) => add((message as { socket: Socket }).socket, 0),
		'http.server.request.start': (message: unknown) =>
			add((message as { socket: Socket }).socket, 1),
		'http.server.response.finish': (message: unknown) =>
			finished((message as { socket: Socket }).socket)
	};
	for (const [name, listener] of Object.entries(listeners)) subscribe(name, listener);

	return {
		/** Closes the connections with no request under way, and the others as they finish. */
		dropWaiting() {
			stopping = true;
			for (const [socket, requests] of open) if (requests <= 0) socket.destroy();
		},
		stop() {
			for (const [name, listener] of Object.entries(listeners)) unsubscribe(name, listener);
		}
	};
}

/** Lets go of waiting connections when the process is asked to stop. */
export function dropWaitingOnSignal(): void {
	const connections = watchConnections();
	for (const signal of ['SIGTERM', 'SIGINT'] as const) {
		process.once(signal, () => {
			connections.dropWaiting();
			// Where nothing else is listening, the signal must still do what it would have done.
			if (!process.listenerCount(signal)) process.kill(process.pid, signal);
		});
	}
}

/**
 * A request can outlast its connection, when the browser has gone. The server then counts as
 * closed with that request still wanting the database.
 */
export function trackRequests() {
	let count = 0;
	const waiting = new Set<() => void>();

	return {
		async during<T>(run: () => T | Promise<T>): Promise<T> {
			count++;
			try {
				return await run();
			} finally {
				if (!--count) waiting.forEach((done) => done());
			}
		},
		/** Resolves once none is under way, and after `limitMs` whether or not. */
		settled(limitMs: number): Promise<void> {
			if (!count) return Promise.resolve();
			return new Promise((resolve) => {
				const done = () => {
					clearTimeout(timer);
					waiting.delete(done);
					resolve();
				};
				const timer = setTimeout(done, limitMs);
				waiting.add(done);
			});
		}
	};
}
