export interface ImplementationReviewer {
	name: string;
	description: string;
}

export interface PlanConfig {
	reviewers: string[];
	implementationReviewers: ImplementationReviewer[];
}

export const DEFAULT_PLAN_REVIEWERS: string[] = ["plan-reviewer"];

export const DEFAULT_IMPLEMENTATION_REVIEWERS: ImplementationReviewer[] = [
	{ name: "reviewer", description: "Always. Any change that touches code." },
	{
		name: "security-reviewer",
		description: "Add when the plan touches network boundaries, money, sign-in, untrusted input or identity.",
	},
];

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function defaults(): PlanConfig {
	return {
		reviewers: [...DEFAULT_PLAN_REVIEWERS],
		implementationReviewers: DEFAULT_IMPLEMENTATION_REVIEWERS.map((entry) => ({ ...entry })),
	};
}

export function resolvePlanConfig(settings: unknown): PlanConfig {
	if (!isPlainObject(settings) || settings.plan === undefined) return defaults();
	const plan = settings.plan;
	if (!isPlainObject(plan)) throw new Error("plan must be an object");
	const config = defaults();
	if (plan.plan_reviewers !== undefined) {
		if (!Array.isArray(plan.plan_reviewers)) {
			throw new Error("plan.plan_reviewers must be an array of agent names");
		}
		const names: string[] = [];
		for (const value of plan.plan_reviewers) {
			if (typeof value !== "string" || value.trim() === "") {
				throw new Error("plan.plan_reviewers must hold non-empty agent names");
			}
			const name = value.trim();
			if (names.includes(name)) throw new Error(`plan.plan_reviewers lists "${name}" twice`);
			names.push(name);
		}
		config.reviewers = names;
	}
	if (plan.imp_reviewers !== undefined) {
		if (!isPlainObject(plan.imp_reviewers)) {
			throw new Error("plan.imp_reviewers must be an object of agent name to description");
		}
		const entries: ImplementationReviewer[] = [];
		for (const [key, value] of Object.entries(plan.imp_reviewers)) {
			if (typeof value !== "string" || value.trim() === "") {
				throw new Error(`plan.imp_reviewers."${key}" must be a non-empty string`);
			}
			entries.push({ name: key.trim(), description: value.trim() });
		}
		config.implementationReviewers = entries;
	}
	return config;
}
