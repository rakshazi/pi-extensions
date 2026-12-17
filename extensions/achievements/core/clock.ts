const at = (d: Date, h: number, m: number) => d.getHours() === h && d.getMinutes() === m;

const DATES: ReadonlyArray<[fact: string, month: number, days: number[]]> = [
	["date.newyear", 0, [1]],
	["date.valentine", 1, [14]],
	["date.leap", 1, [29]],
	["date.pi", 2, [14]],
	["date.fools", 3, [1]],
	["date.may4", 4, [4]],
	["date.towel", 4, [25]],
	["date.halloween", 9, [31]],
	["date.xmas", 11, [24, 25]],
	["date.nye", 11, [31]],
];

export const CLOCK: ReadonlyArray<[fact: string, test: (d: Date) => boolean]> = [
	["clock.lunch", (d) => d.getHours() === 12 || d.getHours() === 13],
	["clock.1337", (d) => at(d, 13, 37)],
	["clock.420", (d) => at(d, 4, 20) || at(d, 16, 20)],
	["clock.midnight", (d) => at(d, 0, 0)],
	["clock.1111", (d) => at(d, 11, 11)],
	["clock.1234", (d) => at(d, 12, 34)],
	["clock.witching", (d) => d.getHours() === 3],
	["clock.monday", (d) => d.getDay() === 1 && d.getHours() < 9],
	["clock.friday-eve", (d) => d.getDay() === 5 && d.getHours() >= 18],
	...DATES.map(([f, m, days]): [string, (d: Date) => boolean] => [f, (d) => d.getMonth() === m && days.includes(d.getDate())]),
	["date.fri13", (d) => d.getDay() === 5 && d.getDate() === 13],
	["date.programmer", (d) => Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(d.getFullYear(), 0, 1).getTime()) / 86_400_000) === 255],
	["work.night", (d) => d.getHours() <= 4],
	["work.weekend", (d) => d.getDay() === 0 || d.getDay() === 6],
];

export const WORK = ["work.night", "work.weekend"];

export function clockFacts(now: Date): string[] {
	return CLOCK.filter(([f, test]) => !WORK.includes(f) && test(now)).map(([f]) => f);
}

export function workFacts(now: Date): string[] {
	return CLOCK.filter(([f, test]) => WORK.includes(f) && test(now)).map(([f]) => f);
}
