/** Parse Google batchexecute / XSSI responses. */

export function stripXssiPrefix(body: string): string {
    if (body.startsWith(")]}'")) {
        const newline = body.indexOf('\n');
        return newline >= 0 ? body.slice(newline + 1) : body.slice(4);
    }
    return body;
}

export interface BatchRpcResult {
    rpcId: string;
    payload: string | null;
}

export function parseBatchExecuteResponse(body: string): BatchRpcResult[] {
    const stripped = stripXssiPrefix(body).trim();
    if (!stripped) return [];

    const results: BatchRpcResult[] = [];
    const lines = stripped.split('\n').filter((line) => line.trim().length > 0);

    for (let i = 0; i < lines.length - 1; i += 1) {
        const length = Number.parseInt(lines[i], 10);
        if (!Number.isFinite(length)) continue;
        const jsonLine = lines[i + 1];
        if (!jsonLine || jsonLine.length < length - 5) continue;
        try {
            const parsed = JSON.parse(jsonLine) as unknown[];
            for (const entry of parsed) {
                if (!Array.isArray(entry) || entry.length < 3) continue;
                if (entry[0] === 'wrb.fr' && typeof entry[1] === 'string') {
                    results.push({
                        rpcId: entry[1],
                        payload: typeof entry[2] === 'string' ? entry[2] : entry[2] == null ? null : JSON.stringify(entry[2]),
                    });
                }
            }
        } catch {
            // ignore malformed chunk
        }
        i += 1;
    }

    if (!results.length) {
        try {
            const parsed = JSON.parse(stripped) as unknown[];
            for (const entry of parsed) {
                if (!Array.isArray(entry) || entry.length < 3) continue;
                if (entry[0] === 'wrb.fr' && typeof entry[1] === 'string') {
                    results.push({
                        rpcId: entry[1],
                        payload: typeof entry[2] === 'string' ? entry[2] : entry[2] == null ? null : JSON.stringify(entry[2]),
                    });
                }
            }
        } catch {
            return [];
        }
    }

    return results;
}