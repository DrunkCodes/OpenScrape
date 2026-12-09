export const SEARCH_PAGE_SIZE = 20;

export function buildSearchPb(lat: number, lng: number, zoom = 13.1, offset = 0): string {
    return (
        `!4m12!1m3!1d3826.902183192154!2d${lng}!3d${lat}!2m3!1f0!2f0!3f0!3m2!1i600!2i800!4f${zoom}!7i20!8i${offset}` +
        '!10b1!12m22!1m3!18b1!30b1!34e1!2m3!5m1!6e2!20e3!4b0!10b1!12b1!13b1!16b1!17m1!3e1!20m3!5e2!6b1!14b1!46m1!1b0!96b1!19m4!2m3!1i360!2i120!4i8'
    );
}

export interface PlacePbInput {
    dataId: string;
    title: string;
    latitude: number;
    longitude: number;
    kgId?: string | null;
}

export function buildPlacePb(input: PlacePbInput): string {
    const alt = 3022;
    const titleToken = encodeURIComponent(input.title).replace(/%20/g, '+');
    let pb = `!1m17!1s${input.dataId}!2s${titleToken}`;
    pb += `!3m8!1m3!1d${alt}!2d${input.longitude}!3d${input.latitude}!3m2!1i1024!2i768!4f13.1!4m2!3d${input.latitude}!4d${input.longitude}`;
    if (input.kgId) {
        pb += `!15m2!1m1!4s${encodeURIComponent(input.kgId)}`;
    }
    return pb;
}