import type { ActorInput, RunContext } from '../types.js';
import type { GooglePlayClient } from '../utils/googlePlayClient.js';
import { extractAppId } from '../utils/googlePlayClient.js';
import { mapAppDetail } from '../utils/mapping.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runAppDetails(
    input: ActorInput,
    client: GooglePlayClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const hl = (input.language ?? 'en').trim() || 'en';
    const gl = (input.country ?? 'US').trim().toUpperCase() || 'US';

    const targets: { label: string; appId: string }[] = [];
    for (const raw of input.appIds ?? []) {
        const id = raw.trim();
        if (id) targets.push({ label: id, appId: id });
    }
    for (const raw of input.appUrls ?? []) {
        const id = extractAppId(raw.trim());
        if (id) targets.push({ label: raw.trim(), appId: id });
    }

    if (!targets.length) {
        ctx.log.warning(LogMessages.detailsSkip);
        return;
    }
    ctx.log.info(LogMessages.detailsStart(targets.length));

    await mapWithConcurrency(targets, DETAIL_CONCURRENCY, async (target, index) => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            const detail = await client.getAppDetails(target.appId, hl, gl);
            if (!detail) {
                ctx.log.warning(LogMessages.detailsMissing(target.label));
                return;
            }
            const record = mapAppDetail(detail);
            const ok = await ctx.pushData(record, `detail:${record.appId ?? `t-${index}`}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(target.label));
        }
    });

    ctx.log.info(LogMessages.detailsDone(await state.getTotalPushed()));
}
