// While another item waits, the one on screen leaves after this long at most.
export const QUEUED_HOLD_MS = 4000;

export interface Queue<T> {
	push(item: T): void;
	stop(): void;
}

export function createQueue<T>({ hold, show }: { hold: (item: T) => number; show: (item: T | undefined) => void }): Queue<T> {
	const waiting: T[] = [];
	let current: T | undefined;
	let shownAt = 0;
	let timer: NodeJS.Timeout | undefined;

	const schedule = () => {
		clearTimeout(timer);
		if (current === undefined) return;
		const full = hold(current);
		const due = waiting.length > 0 ? Math.min(full, QUEUED_HOLD_MS) : full;
		timer = setTimeout(next, Math.max(0, shownAt + due - Date.now()));
		timer.unref();
	};

	function next(): void {
		current = waiting.shift();
		if (current === undefined) {
			show(undefined);
			return;
		}
		shownAt = Date.now();
		show(current);
		schedule();
	}

	return {
		push(item) {
			if (current === undefined) {
				waiting.push(item);
				next();
				return;
			}
			waiting.push(item);
			schedule();
		},
		stop() {
			clearTimeout(timer);
			timer = undefined;
			waiting.length = 0;
			current = undefined;
		},
	};
}
