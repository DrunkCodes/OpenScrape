import type { ActorInput, NormalizedInput, PropertySearchInput, PropertyDetailInput, AgentSearchInput, AgentDetailInput, MarketDataInput } from './types.js';

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

function arr<T>(value: T[] | undefined): T[] {
    return Array.isArray(value) ? value.filter((v) => v !== null && v !== undefined && String(v).trim() !== '') : [];
}

const defaultPropertySearch: PropertySearchInput = {};
const defaultPropertyDetails: PropertyDetailInput = {};
const defaultAgentSearch: AgentSearchInput = {};
const defaultAgentDetails: AgentDetailInput = {};
const defaultMarketData: MarketDataInput = {};

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    return {
        enablePropertySearch: rawInput.enablePropertySearch === true,
        enablePropertyDetails: rawInput.enablePropertyDetails === true,
        enableAgentSearch: rawInput.enableAgentSearch === true,
        enableAgentDetails: rawInput.enableAgentDetails === true,
        enableMarketData: rawInput.enableMarketData === true,

        propertySearch: rawInput.propertySearch ?? defaultPropertySearch,
        propertyDetails: rawInput.propertyDetails ?? defaultPropertyDetails,
        agentSearch: rawInput.agentSearch ?? defaultAgentSearch,
        agentDetails: rawInput.agentDetails ?? defaultAgentDetails,
        marketData: rawInput.marketData ?? defaultMarketData,

        maxItems: clamp(rawInput.maxItems ?? 100, 1, 10000),
    };
}