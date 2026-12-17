export type Action = "next" | "prev" | "up" | "down" | "pageUp" | "pageDown" | "home" | "end";
export type NavEvent = "tour" | "bottom";

export interface Nav {
	tab: number;
	sel: number;
	top: number;
	visited: Set<number>;
	toured: boolean;
	bottomed: boolean;
}

export function newNav(): Nav {
	return { tab: 0, sel: 0, top: 0, visited: new Set([0]), toured: false, bottomed: false };
}

// rows: length of the current tab's list; span: rows one page holds. tour and bottom fire once per opening.
export function navigate(s: Nav, act: Action, tabs: number, rows: number, span: number): NavEvent[] {
	const out: NavEvent[] = [];
	if (act === "next" || act === "prev") {
		s.tab = (s.tab + (act === "next" ? 1 : -1) + tabs) % tabs;
		s.sel = s.top = 0;
		s.visited.add(s.tab);
		if (s.visited.size === tabs && !s.toured) {
			s.toured = true;
			out.push("tour");
		}
		return out;
	}
	const last = rows - 1;
	const to = { up: s.sel - 1, down: s.sel + 1, pageUp: s.sel - span, pageDown: s.sel + span, home: 0, end: last }[act];
	s.sel = Math.max(0, Math.min(last, to));
	if (s.sel === last && last > 0 && !s.bottomed) {
		s.bottomed = true;
		out.push("bottom");
	}
	return out;
}
