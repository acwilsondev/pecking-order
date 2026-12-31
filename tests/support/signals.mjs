// Windows can't deliver SIGTERM to a child: it is raised from inside instead, on request.
process.on('message', (message) => {
	const signal = /** @type {NodeJS.Signals} */ (message);
	process.emit(signal, signal);
});
process.channel?.unref();
