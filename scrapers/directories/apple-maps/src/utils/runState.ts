export interface RunState {
    recordsWritten: number;
    tasksCompleted: number;
    stopped: boolean;
}

export function createRunState(): RunState {
    return {
        recordsWritten: 0,
        tasksCompleted: 0,
        stopped: false,
    };
}
