export class InputValidationError extends Error {}
export class CollectionError extends Error {
    constructor() { super('Temporary network issue while fetching details'); }
}
export function safeErrorMessage(error: unknown): string {
    return error instanceof InputValidationError ? error.message : 'Temporary network issue while fetching details';
}
