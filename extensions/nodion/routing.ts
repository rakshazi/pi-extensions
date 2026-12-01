// Nodion's optional request-body `provider` routing object, overlaid on every chat request.
import type { ProviderStreams } from "@earendil-works/pi-ai";

export const PROVIDER_SORTS = ["price", "latency", "throughput", "priority"] as const;
export type ProviderSort = (typeof PROVIDER_SORTS)[number];

/** Nodion's optional request-body `provider` object. Absent keys are not sent. */
export interface ProviderRouting {
	readonly only?: readonly string[];
	readonly ignore?: readonly string[];
	readonly sort?: ProviderSort;
	readonly allow_fallbacks?: boolean;
}

/** True only for the four values Nodion accepts; every other value makes it answer 400. */
export function isProviderSort(value: unknown): value is ProviderSort {
	return typeof value === "string" && (PROVIDER_SORTS as readonly string[]).includes(value);
}

/** The same API with Nodion routing added to every chat request's body. */
export function withProviderRouting(api: ProviderStreams, routing: ProviderRouting | undefined): ProviderStreams {
	if (routing === undefined) return api;
	return {
		...api,
		stream: (model, context, options) =>
			api.stream({ ...model, samplingParams: { ...model.samplingParams, provider: routing } }, context, options),
		streamSimple: (model, context, options) =>
			api.streamSimple({ ...model, samplingParams: { ...model.samplingParams, provider: routing } }, context, options),
	};
}
