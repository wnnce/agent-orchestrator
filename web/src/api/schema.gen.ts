// Generated from openapi.json by `bun run generate:api`. Do not edit.

export interface paths {
    "/api/v1/pipeline-node-runs/{nodeRunId}/logs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List persisted structured logs for a pipeline node run */
        get: {
            parameters: {
                query?: {
                    afterSeq?: number | null;
                    level?: "debug" | "info" | "warn" | "error";
                    limit?: number;
                };
                header?: never;
                path: {
                    nodeRunId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Ordered node run log entries */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            logs: components["schemas"]["PipelineNodeLogRecord"][];
                            nodeRunId: string;
                        };
                    };
                };
                /** @description Invalid request parameters or payload */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Operation conflicts with current resource state */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/pipeline-runs/{runId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get pipeline run detail including pinned topology revision and node run history */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    runId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Pipeline run detail */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            actionCount: number;
                            cleanups: components["schemas"]["PipelineCleanupRecord"][];
                            nodeRuns: components["schemas"]["PipelineNodeRunRecord"][];
                            revision: components["schemas"]["PipelineRevisionRecord"];
                            run: components["schemas"]["PipelineRunRecord"];
                        };
                    };
                };
                /** @description Invalid request parameters or payload */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Operation conflicts with current resource state */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/pipeline-runs/{runId}/actions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List immutable action audit records for a pipeline run */
        get: {
            parameters: {
                query?: {
                    action?: "pipeline_next" | "pipeline_prev" | "pipeline_request_input" | "pipeline_fail" | "pipeline_finish" | "human_approve" | "human_respond" | "human_revise" | "human_reject" | "human_retry" | "human_finish" | "human_cancel" | "system_fallback" | "system_loop_breaker" | "system_settled";
                    afterSeq?: number | null;
                    limit?: number;
                    nodeId?: string;
                };
                header?: never;
                path: {
                    runId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Ordered pipeline action records */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            actions: components["schemas"]["PipelineActionRecord"][];
                            runId: string;
                        };
                    };
                };
                /** @description Invalid request parameters or payload */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Operation conflicts with current resource state */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/pipeline-runs/{runId}/approve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Approve what a pipeline run waiting for approval proposes */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    runId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        actorId?: string;
                        data?: {
                            [key: string]: unknown;
                        };
                        humanNote?: string;
                        metadata?: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            responses: {
                /** @description Updated pipeline run */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            run: components["schemas"]["PipelineRunRecord"];
                        };
                    };
                };
                /** @description Invalid request parameters or payload */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Operation conflicts with current resource state */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/pipeline-runs/{runId}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Give up a pipeline run; it then runs its cleanups and removes its workspace */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    runId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        actorId?: string;
                        reason?: string;
                    };
                };
            };
            responses: {
                /** @description Settling pipeline run */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            run: components["schemas"]["PipelineRunRecord"];
                        };
                    };
                };
                /** @description Invalid request parameters or payload */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Operation conflicts with current resource state */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/pipeline-runs/{runId}/cleanups/retry": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Run the failed cleanups of an ended pipeline run again */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    runId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description How many cleanups were retried */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            retried: number;
                            run: components["schemas"]["PipelineRunRecord"];
                        };
                    };
                };
                /** @description Invalid request parameters or payload */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Operation conflicts with current resource state */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/pipeline-runs/{runId}/finish": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** End a pipeline run that has reached its conclusion; it then runs its cleanups */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    runId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        actorId?: string;
                        reason?: string;
                        summary: string;
                    };
                };
            };
            responses: {
                /** @description Settling pipeline run */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            run: components["schemas"]["PipelineRunRecord"];
                        };
                    };
                };
                /** @description Invalid request parameters or payload */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Operation conflicts with current resource state */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/pipeline-runs/{runId}/reject": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Reject a pipeline run back to an allowed upstream node */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    runId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        actorId?: string;
                        data?: {
                            [key: string]: unknown;
                        };
                        feedback: string;
                        metadata?: {
                            [key: string]: unknown;
                        };
                        reason: string;
                        targetNodeId?: string;
                    };
                };
            };
            responses: {
                /** @description Updated pipeline run */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            run: components["schemas"]["PipelineRunRecord"];
                        };
                    };
                };
                /** @description Invalid request parameters or payload */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Operation conflicts with current resource state */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/pipeline-runs/{runId}/respond": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Answer a pipeline run that waits for input */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    runId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        actorId?: string;
                        values: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            responses: {
                /** @description Updated pipeline run */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            run: components["schemas"]["PipelineRunRecord"];
                        };
                    };
                };
                /** @description Invalid request parameters or payload */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Operation conflicts with current resource state */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/pipeline-runs/{runId}/retry": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Retry a failed pipeline run from its current node */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    runId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        actorId?: string;
                        preserveStepState?: boolean;
                    };
                };
            };
            responses: {
                /** @description Updated pipeline run */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            run: components["schemas"]["PipelineRunRecord"];
                        };
                    };
                };
                /** @description Invalid request parameters or payload */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Operation conflicts with current resource state */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/pipeline-runs/{runId}/revise": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Send an agent's proposal back to it with feedback instead of approving it */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    runId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        actorId?: string;
                        feedback: string;
                    };
                };
            };
            responses: {
                /** @description Updated pipeline run */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            run: components["schemas"]["PipelineRunRecord"];
                        };
                    };
                };
                /** @description Invalid request parameters or payload */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Operation conflicts with current resource state */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/pipeline-runs/{runId}/signal": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Immediately wake a pipeline run waiting on a TS waitUntil poll */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    runId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Signal accepted and run queued for re-evaluation */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            run: components["schemas"]["PipelineRunRecord"];
                            woken: boolean;
                        };
                    };
                };
                /** @description Invalid request parameters or payload */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Operation conflicts with current resource state */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List managed projects */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description List of configured projects */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            projects: components["schemas"]["ProjectSummary"][];
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/events": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Subscribe to a project's domain events via SSE
         * @description Streams every built-in domain event of the project as it is published, each as an SSE message named after the event type with the JSON event as data. The first message is `connected`. A reader that falls behind gets only the newest state event of each subject.
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    projectId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Server-Sent Events stream of `session.created`, `session.changed`, `session.ended`, `turn.finished`, `pipeline.run.changed`, `pipeline.node.finished`, `pipeline.cleanup.failed`, `task.execution.finished` */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "text/event-stream": string;
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/hooks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List the HTTP hooks a project loaded */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    projectId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Hooks served at /hooks/{projectId}/{hookId} */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            hooks: components["schemas"]["ProjectHook"][];
                            projectId: string;
                        };
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/listeners": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List the event listeners a project loaded (_global_: those of every project) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    projectId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Listeners with their delivery counts since the service started */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            listeners: components["schemas"]["ProjectListener"][];
                            projectId: string;
                        };
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/memory/categories": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Create a memory category */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    projectId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        description: string;
                        name: string;
                    };
                };
            };
            responses: {
                /** @description Created category */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MemoryNode"];
                    };
                };
                /** @description Invalid request parameters or payload */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Operation conflicts with current resource state */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/memory/keywords/{name}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Delete a category without keywords or a keyword without memories */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    /** @description A category or keyword name */
                    name: string;
                    projectId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Deleted */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Operation conflicts with current resource state */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        /** Rename a category or keyword, change its description, or move a keyword */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    /** @description A category or keyword name */
                    name: string;
                    projectId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** @description Moves a keyword to this category */
                        category?: string;
                        /** @description Null clears a keyword's description */
                        description?: string | null;
                        name?: string;
                    };
                };
            };
            responses: {
                /** @description Updated node */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MemoryNode"];
                    };
                };
                /** @description Invalid request parameters or payload */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Operation conflicts with current resource state */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/projects/{projectId}/memory/keywords/{name}/merge": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Merge a category or keyword into another of the same level */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    /** @description A category or keyword name */
                    name: string;
                    projectId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        into: string;
                    };
                };
            };
            responses: {
                /** @description The node merged into, with the merged names as aliases */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MemoryNode"];
                    };
                };
                /** @description Invalid request parameters or payload */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/memory/memories": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List memories, newest first or by relevance to a query */
        get: {
            parameters: {
                query?: {
                    /** @description A keyword, or a category for all its keywords */
                    keyword?: string;
                    /** @description Default 50 */
                    limit?: number;
                    offset?: number | null;
                    /** @description Full-text search; searches active memories only */
                    query?: string;
                    status?: "active" | "archived";
                };
                header?: never;
                path: {
                    projectId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Memories */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            memories: components["schemas"]["MemorySummary"][];
                            total: number;
                        };
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/memory/memories/{hash}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** A memory in full */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    /** @description 7 lowercase hex digits */
                    hash: string;
                    projectId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Memory */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MemoryView"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        /** Delete a memory; its hash is never reused and its revisions are kept */
        delete: {
            parameters: {
                query: {
                    version: number;
                };
                header?: never;
                path: {
                    /** @description 7 lowercase hex digits */
                    hash: string;
                    projectId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Deleted */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Operation conflicts with current resource state */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        /** Change a memory's content, keywords or status (archive or restore) */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    /** @description 7 lowercase hex digits */
                    hash: string;
                    projectId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        body?: string;
                        /** @description Existing keyword names */
                        keywords?: string[];
                        /** @enum {string} */
                        status?: "active" | "archived";
                        title?: string;
                        /** @description The version edited */
                        version: number;
                    };
                };
            };
            responses: {
                /** @description Updated memory */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MemoryView"];
                    };
                };
                /** @description Invalid request parameters or payload */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Operation conflicts with current resource state */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/projects/{projectId}/memory/memories/{hash}/revisions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** A memory's revisions, newest first, also after it was deleted */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    /** @description 7 lowercase hex digits */
                    hash: string;
                    projectId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Revisions */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            revisions: components["schemas"]["MemoryRevision"][];
                        };
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/memory/metrics": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** How well the memory served the project's agents: recall, lookup, writes, health */
        get: {
            parameters: {
                query?: {
                    /** @description The period, in days back from now (default 30) */
                    days?: number;
                };
                header?: never;
                path: {
                    projectId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Memory metrics */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MemoryMetrics"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/memory/tree": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The memory directory: categories, their keywords and counts */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    projectId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Memory directory */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MemoryTree"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/metrics": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get time-series metrics and usage breakdowns for a project */
        get: {
            parameters: {
                query?: {
                    range?: "7d" | "14d" | "30d";
                    /** @description Set true/1 to bypass short-lived server cache */
                    refresh?: "0" | "1" | "true" | "false";
                    tz?: string;
                };
                header?: never;
                path: {
                    projectId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Aggregated daily metrics, token usage, and model/source breakdowns */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ProjectMetrics"];
                    };
                };
                /** @description Invalid request parameters or payload */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/overview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get live operational overview for a project */
        get: {
            parameters: {
                query?: {
                    /** @description Preview items per section */
                    limit?: number;
                    /** @description Set true/1 to bypass short-lived server cache */
                    refresh?: "0" | "1" | "true" | "false";
                };
                header?: never;
                path: {
                    projectId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Live project status counts, attention items, and active work */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ProjectOverview"];
                    };
                };
                /** @description Invalid request parameters or payload */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/pipelines": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List pipelines configured for a project */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    projectId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Project pipelines with active run counts and topology versions */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            pipelines: components["schemas"]["PipelineSummaryWithVersions"][];
                            projectId: string;
                        };
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/pipelines/{pipelineId}/runs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List pipeline runs with optional version, status, and node filters */
        get: {
            parameters: {
                query?: {
                    /** @description Keyset pagination: only runs created before this `id` */
                    beforeId?: number;
                    limit?: number;
                    nodeId?: string;
                    status?: "queued" | "running" | "waiting" | "waiting_human" | "failed" | "settling" | "completed" | "cancelled";
                    version?: number;
                };
                header?: never;
                path: {
                    pipelineId: string;
                    projectId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Matching pipeline runs */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            pipelineId: string;
                            projectId: string;
                            runs: components["schemas"]["PipelineRunRecord"][];
                        };
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        /** Start a new pipeline run (idempotent when externalKey is provided) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    pipelineId: string;
                    projectId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        createdBy?: string;
                        data?: {
                            [key: string]: unknown;
                        };
                        description?: string;
                        externalKey?: string;
                        externalUrl?: string;
                        metadata?: {
                            [key: string]: unknown;
                        };
                        title: string;
                    };
                };
            };
            responses: {
                /** @description Existing pipeline run matched by externalKey */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            created: boolean;
                            run: components["schemas"]["PipelineRunRecord"];
                        };
                    };
                };
                /** @description New pipeline run created */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            created: boolean;
                            run: components["schemas"]["PipelineRunRecord"];
                        };
                    };
                };
                /** @description Invalid request parameters or payload */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Operation conflicts with current resource state */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/reload/{kind}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Reload one kind of project module */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    kind: "tasks" | "hooks" | "listeners" | "pipelines" | "extensions" | "memory";
                    projectId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Modules published for new executions */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            kind: "tasks" | "hooks" | "listeners" | "pipelines" | "extensions" | "memory";
                            loadedCount: number;
                            projectId: string;
                        };
                    };
                };
                /** @description Invalid request parameters or payload */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Missing or invalid Bearer API token */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Module reload failed */
                500: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Project is not accepting reloads */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/sessions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Create a session within a specific project */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    projectId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        external?: {
                            channel: string;
                            conversationId: string;
                            threadId?: string;
                        };
                        /** @description Optional model identifier override */
                        model?: string;
                        /** @description Optional initial prompt turn submitted upon creation */
                        query?: string;
                        /**
                         * @description Optional reasoning effort override
                         * @enum {string}
                         */
                        reasoningEffort?: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                        /** @description Optional runtime adapter override */
                        runtime?: string;
                        title?: string;
                    };
                };
            };
            responses: {
                /** @description Session created */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            routedProject: string;
                            session: components["schemas"]["SessionRoute"];
                            turn?: components["schemas"]["TurnRecord"];
                        };
                    };
                };
                /** @description Invalid request parameters or payload */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/skills": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List available skills for a project */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    projectId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Skills discovered for the project */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            projectId: string;
                            skills: components["schemas"]["ProjectSkill"][];
                        };
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/tasks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List tasks configured for a project */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    projectId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Project tasks with current schedule state */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            projectId: string;
                            tasks: components["schemas"]["TaskWithSchedule"][];
                        };
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/tasks/{taskId}/executions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List execution history for a specific task */
        get: {
            parameters: {
                query?: {
                    /** @description Cursor ID for pagination */
                    beforeId?: number;
                    /** @description Alias for `beforeId` */
                    cursor?: number;
                    /** @description Page size (1–200, default: 20) */
                    limit?: number;
                    status?: "success" | "failed" | "skipped_overlapping" | "timeout";
                };
                header?: never;
                path: {
                    projectId: string;
                    taskId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Paginated task execution history */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            executions: components["schemas"]["TaskExecutionRecord"][];
                            hasMore: boolean;
                            nextBeforeId: number | null;
                            taskKey: string;
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/tasks/{taskId}/run": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Trigger immediate execution of a project task */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    projectId: string;
                    taskId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Task dispatch status */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            message: string;
                            projectId: string;
                            queued: boolean;
                            taskId: string;
                        };
                    };
                };
                /** @description Invalid request parameters or payload */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/tools": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List project-scoped custom tools registered for a project */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    projectId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Project custom tools registered in the project's tool registry */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            projectId: string;
                            tools: components["schemas"]["ProjectTool"][];
                        };
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/runtimes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List registered agent runtimes */
        get: {
            parameters: {
                query?: {
                    /** @description Set to `"false"` or `"0"` to exclude internal/test runtimes (default: true). */
                    includeInternal?: "0" | "1" | "true" | "false";
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Available agent runtimes */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            runtimes: components["schemas"]["RuntimeCatalogEntry"][];
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/runtimes/{runtimeType}/models": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List supported models for a runtime */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    runtimeType: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Models and default reasoning efforts for the specified runtime */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            defaultReasoningEfforts: string[];
                            models: components["schemas"]["RuntimeModel"][];
                            runtime: string;
                        };
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/scheduled-jobs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List scheduled jobs */
        get: {
            parameters: {
                query?: {
                    /** @description Maximum number of jobs (default: 50) */
                    limit?: number;
                    projectId?: string;
                    sessionId?: string;
                    /** @description Numeric status code: 0=COMPLETED, 1=PENDING, 2=RUNNING, 3=CANCELLED, 4=ABANDONED */
                    status?: number | null;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Matching scheduled jobs */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            jobs: components["schemas"]["ScheduledJobRecord"][];
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/scheduled-jobs/{jobId}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Cancel a pending scheduled job */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    jobId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Cancellation result */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            jobId: string;
                            success: boolean;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List sessions */
        get: {
            parameters: {
                query?: {
                    /** @description Optional project ID filter */
                    projectId?: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description List of sessions */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            sessions: components["schemas"]["SessionRoute"][];
                        };
                    };
                };
            };
        };
        put?: never;
        /** Create a session (auto-routed or explicit project) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        external?: {
                            channel: string;
                            conversationId: string;
                            threadId?: string;
                        };
                        /** @description Optional model identifier override */
                        model?: string;
                        /** @description Target project ID; omitted to auto-route by query */
                        projectId?: string;
                        /** @description Optional initial prompt turn submitted upon creation */
                        query?: string;
                        /**
                         * @description Optional reasoning effort override
                         * @enum {string}
                         */
                        reasoningEffort?: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                        /** @description Optional runtime adapter override */
                        runtime?: string;
                        title?: string;
                    };
                };
            };
            responses: {
                /** @description Session created */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            routedProject: string;
                            session: components["schemas"]["SessionRoute"];
                            turn?: components["schemas"]["TurnRecord"];
                        };
                    };
                };
                /** @description Invalid request parameters or payload */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{sessionId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get session details and aggregated token usage */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sessionId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Session metadata, project routing info, and usage summary */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            project: components["schemas"]["ProjectRouting"];
                            session: components["schemas"]["SessionRoute"];
                            usage: components["schemas"]["SessionUsageSummary"];
                        };
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        /** Delete a session and clean up its workspace */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sessionId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Session deleted */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            sessionId: string;
                            /** @enum {string} */
                            status: "deleted";
                        };
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        /** Rename a session */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sessionId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        title: string;
                    };
                };
            };
            responses: {
                /** @description Session renamed */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            sessionId: string;
                            /** @enum {string} */
                            status: "ok";
                            title: string;
                        };
                    };
                };
                /** @description Invalid request parameters or payload */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/sessions/{sessionId}/approvals": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Approve or reject a pending runtime tool approval request */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sessionId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** @enum {string} */
                        decision: "approved" | "rejected";
                        requestId: string;
                    };
                };
            };
            responses: {
                /** @description Control command accepted */
                202: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            status: "accepted";
                        };
                    };
                };
                /** @description Invalid request parameters or payload */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{sessionId}/artifacts": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List session artifacts */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sessionId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Session artifacts */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            artifacts: components["schemas"]["ArtifactRecord"][];
                        };
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{sessionId}/artifacts/{artifactId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Download a session artifact */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    artifactId: string;
                    sessionId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Raw artifact content */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/octet-stream": string;
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{sessionId}/compact": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Trigger context compaction for a session */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sessionId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Control command accepted */
                202: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            status: "accepted";
                        };
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{sessionId}/events": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Fetch session event history or subscribe via SSE
         * @description Returns JSON event history by default, or streams canonical events as Server-Sent Events when `Accept: text/event-stream` is set.
         */
        get: {
            parameters: {
                query?: {
                    /** @description Return events with sequence > after */
                    after?: number | null;
                    /** @description Consumer cursor source for SSE (default: web) */
                    source?: string;
                };
                header?: {
                    /** @description Alternative cursor sequence for SSE reconnects */
                    "last-event-id"?: string;
                };
                path: {
                    sessionId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Event history JSON or live SSE stream */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            events: components["schemas"]["EventRecord"][];
                        };
                        "text/event-stream": string;
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{sessionId}/interrupt": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Interrupt the active turn */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sessionId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Control command accepted */
                202: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            status: "accepted";
                        };
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{sessionId}/rename": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Rename a session (POST alias) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sessionId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        title: string;
                    };
                };
            };
            responses: {
                /** @description Session renamed */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            sessionId: string;
                            /** @enum {string} */
                            status: "ok";
                            title: string;
                        };
                    };
                };
                /** @description Invalid request parameters or payload */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{sessionId}/steer": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Steer an in-progress turn */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sessionId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** @default  */
                        input?: string;
                    };
                };
            };
            responses: {
                /** @description Control command accepted */
                202: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            status: "accepted";
                        };
                    };
                };
                /** @description Invalid request parameters or payload */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{sessionId}/turns": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Submit a new turn to a session */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sessionId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** @default  */
                        input?: string;
                    };
                };
            };
            responses: {
                /** @description Turn accepted and queued */
                202: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            turn: components["schemas"]["TurnRecord"];
                        };
                    };
                };
                /** @description Invalid request parameters or payload */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Operation not permitted on this resource */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Requested resource was not found */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/tasks/executions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List task executions across projects */
        get: {
            parameters: {
                query?: {
                    /** @description Cursor ID for pagination */
                    beforeId?: number;
                    /** @description Alias for `beforeId` */
                    cursor?: number;
                    /** @description Page size (1–200, default: 50) */
                    limit?: number;
                    projectId?: string;
                    status?: "success" | "failed" | "skipped_overlapping" | "timeout";
                    taskKey?: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Paginated global task execution list */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            executions: components["schemas"]["TaskExecutionRecord"][];
                            hasMore: boolean;
                            nextBeforeId: number | null;
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/tasks/executions/{executionId}/logs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Fetch structured logs for a task execution */
        get: {
            parameters: {
                query?: {
                    /** @description Return logs with sequence > afterSeq */
                    afterSeq?: number | null;
                    level?: "debug" | "info" | "warn" | "error";
                    /** @description Page size (1–1000, default: 200) */
                    limit?: number;
                };
                header?: never;
                path: {
                    executionId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Paginated task execution logs */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            executionId: string;
                            hasMore: boolean;
                            logs: components["schemas"]["TaskExecutionLogRecord"][];
                            nextAfterSeq: number;
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/tool-executions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List the tool calls agents made */
        get: {
            parameters: {
                query?: {
                    /** @description Maximum number of records (default: 50) */
                    limit?: number;
                    ownerId?: string;
                    ownerKind?: "task" | "pipeline";
                    projectId?: string;
                    sessionId?: string;
                    toolName?: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Tool execution records */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            executions: components["schemas"]["ToolExecutionRecord"][];
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/webhooks/{projectId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Ingest an HTTP webhook event for a project */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    projectId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** @description Optional external conversation identifier */
                        conversationId?: string;
                        /** @description Prompt input text */
                        input?: string;
                        /** @description Optional idempotency key for inbound routing */
                        messageId?: string;
                        /** @description Alias for `input` */
                        query?: string;
                        /** @description Existing session ID to append a turn to */
                        sessionId?: string;
                    };
                };
            };
            responses: {
                /** @description Webhook event accepted */
                202: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            [key: string]: unknown;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/healthz": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Liveness health check */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Service is alive */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            status: "ok";
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/readyz": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Readiness probe */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Service is ready */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            status: "ready";
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        ArtifactRecord: {
            contentType: string;
            createdAt: string;
            id: string;
            kind: string;
            originId: string;
            /** @enum {string} */
            originKind: "session" | "task" | "pipeline" | "pipeline_cleanup" | "hook" | "listener" | "extension";
            path: string;
            projectId: string;
            sizeBytes: number;
            turnId?: string;
        };
        ErrorResponse: {
            /** @description Machine-readable error code or message */
            error: string;
            /** @description Optional human-readable error detail */
            message?: string;
        };
        EventRecord: {
            createdAt: string;
            id: string;
            payload?: unknown;
            projectId: string;
            runtime: string;
            schemaVersion: number;
            sequence: number;
            sessionId: string;
            turnId?: string;
            type: string;
        };
        MemoryMetrics: {
            days: number;
            health: {
                categories: number;
                dormant: components["schemas"]["MemorySummary"][];
                keywords: number;
                memories: {
                    active: number;
                    archived: number;
                };
                noisy: (components["schemas"]["MemorySummary"] & {
                    recalled: number;
                })[];
                singleMemoryKeywordRate: number | null;
            };
            lookup: {
                browses: {
                    category: number;
                    keyword: number;
                    root: number;
                };
                reads: number;
                readsBy: {
                    browse: number;
                    direct: number;
                    recall: number;
                    search: number;
                };
                recentZeroResultQueries: string[];
                searchAdoptionRate: number | null;
                searches: number;
                zeroResultRate: number | null;
                zeroResultSearches: number;
            };
            recall: {
                adopted: number;
                adoptionRate: number | null;
                coverage: number | null;
                meanAdoptedRank: number | null;
                recalled: number;
                runs: number;
                skipped: number;
                triggered: number;
                triggerRate: number | null;
            };
            since: string;
            writes: {
                created: number;
                duplicateSuspectRate: number | null;
                duplicateSuspects: number;
                forgotten: number;
                perHundredTurns: {
                    created: number;
                    forgotten: number;
                    updated: number;
                } | null;
                updated: number;
            };
        };
        MemoryNode: {
            aliases: string[];
            /** @description Null for a category */
            category: string | null;
            description: string | null;
            name: string;
        };
        MemoryRevision: {
            createdAt: string;
            hash: string;
            id: number;
            /** @enum {string} */
            op: "create" | "update" | "archive" | "restore" | "delete";
            reason: string | null;
            snapshot: {
                body: string;
                keywords: string[];
                /** @enum {string} */
                status: "active" | "archived";
                title: string;
            };
            /** @description Who made the change; null for changes made through the API */
            source: {
                originId: string;
                /** @enum {string} */
                originKind: "session" | "task" | "pipeline" | "pipeline_cleanup" | "hook" | "listener" | "extension";
                turnId?: string;
            } | null;
            version: number;
        };
        MemorySummary: {
            hash: string;
            keywords: string[];
            /** @enum {string} */
            status: "active" | "archived";
            title: string;
            updatedAt: string;
        };
        MemoryTree: {
            categories: {
                aliases: string[];
                description: string | null;
                keywordCount: number;
                keywords: {
                    aliases: string[];
                    description: string | null;
                    memoryCount: number;
                    name: string;
                }[];
                memoryCount: number;
                name: string;
            }[];
            memories: {
                active: number;
                archived: number;
            };
        };
        MemoryView: components["schemas"]["MemorySummary"] & {
            body: string;
            /** @description Each keyword with its category */
            categories: {
                [key: string]: string;
            };
            createdAt: string;
            related: components["schemas"]["MemorySummary"][];
            version: number;
        };
        PipelineActionRecord: {
            /** @enum {string} */
            action: "pipeline_next" | "pipeline_prev" | "pipeline_request_input" | "pipeline_fail" | "pipeline_finish" | "human_approve" | "human_respond" | "human_revise" | "human_reject" | "human_retry" | "human_finish" | "human_cancel" | "system_fallback" | "system_loop_breaker" | "system_settled";
            actorId?: string;
            /** @enum {string} */
            actorType: "agent" | "ts" | "human" | "system";
            attempt: number;
            context: {
                artifacts?: string[];
                content?: string;
                data?: {
                    [key: string]: unknown;
                };
                feedback?: string;
                fields?: ({
                    allowOther?: boolean;
                    defaultValue?: string;
                    description?: string;
                    label: string;
                    name: string;
                    options: string[];
                    required?: boolean;
                    /** @enum {string} */
                    type: "select";
                } | {
                    defaultValue?: string[];
                    description?: string;
                    label: string;
                    name: string;
                    options: string[];
                    required?: boolean;
                    /** @enum {string} */
                    type: "multi_select";
                } | {
                    defaultValue?: string;
                    description?: string;
                    label: string;
                    name: string;
                    placeholder?: string;
                    required?: boolean;
                    /** @enum {string} */
                    type: "text";
                } | {
                    defaultValue?: string;
                    description?: string;
                    label: string;
                    name: string;
                    placeholder?: string;
                    required?: boolean;
                    /** @enum {string} */
                    type: "textarea";
                } | {
                    defaultValue?: number;
                    description?: string;
                    integer?: boolean;
                    label: string;
                    max?: number;
                    min?: number;
                    name: string;
                    placeholder?: string;
                    required?: boolean;
                    /** @enum {string} */
                    type: "number";
                } | {
                    defaultValue?: boolean;
                    description?: string;
                    label: string;
                    name: string;
                    required?: boolean;
                    /** @enum {string} */
                    type: "boolean";
                })[];
                humanNote?: string;
                metadata?: {
                    [key: string]: unknown;
                };
                question?: string;
                reason?: string;
                summary?: string;
                targetNodeId?: string;
                values?: {
                    [key: string]: unknown;
                };
            };
            createdAt: string;
            fromNodeId: string;
            /** @enum {string} */
            fromStatus: "queued" | "running" | "waiting" | "waiting_human" | "failed" | "settling" | "completed" | "cancelled";
            id?: number;
            nodeId: string;
            nodeRunId?: string;
            projectId: string;
            recordId: string;
            result: {
                [key: string]: unknown;
            };
            runId: string;
            sequence: number;
            toNodeId?: string;
            /** @enum {string} */
            toStatus: "queued" | "running" | "waiting" | "waiting_human" | "failed" | "settling" | "completed" | "cancelled";
        };
        PipelineCleanupRecord: {
            attempts: number;
            cleanupName: string;
            createdAt: string;
            data: {
                [key: string]: unknown;
            };
            finishedAt?: string;
            id?: number;
            key: string;
            lastError?: string;
            logs: {
                createdAt: string;
                fields?: {
                    [key: string]: unknown;
                };
                /** @enum {string} */
                level: "debug" | "info" | "warn" | "error";
                message: string;
            }[];
            nextAttemptAt?: string;
            projectId: string;
            registeredBy: string;
            runId: string;
            sequence: number;
            /** @enum {string} */
            status: "pending" | "done" | "failed";
            updatedAt: string;
        };
        PipelineHumanWait: {
            /** @enum {string} */
            kind: "approval";
            proposal: components["schemas"]["PipelineProposal"];
            summary: string;
        } | {
            askKey?: string;
            fields: ({
                allowOther?: boolean;
                defaultValue?: string;
                description?: string;
                label: string;
                name: string;
                options: string[];
                required?: boolean;
                /** @enum {string} */
                type: "select";
            } | {
                defaultValue?: string[];
                description?: string;
                label: string;
                name: string;
                options: string[];
                required?: boolean;
                /** @enum {string} */
                type: "multi_select";
            } | {
                defaultValue?: string;
                description?: string;
                label: string;
                name: string;
                placeholder?: string;
                required?: boolean;
                /** @enum {string} */
                type: "text";
            } | {
                defaultValue?: string;
                description?: string;
                label: string;
                name: string;
                placeholder?: string;
                required?: boolean;
                /** @enum {string} */
                type: "textarea";
            } | {
                defaultValue?: number;
                description?: string;
                integer?: boolean;
                label: string;
                max?: number;
                min?: number;
                name: string;
                placeholder?: string;
                required?: boolean;
                /** @enum {string} */
                type: "number";
            } | {
                defaultValue?: boolean;
                description?: string;
                label: string;
                name: string;
                required?: boolean;
                /** @enum {string} */
                type: "boolean";
            })[];
            /** @enum {string} */
            kind: "input";
            question: string;
            summary: string;
        };
        PipelineNodeLogRecord: {
            createdAt: string;
            fields?: {
                [key: string]: unknown;
            };
            id?: number;
            /** @enum {string} */
            level: "debug" | "info" | "warn" | "error";
            message: string;
            nodeRunId: string;
            projectId: string;
            runId: string;
            sequence: number;
        };
        PipelineNodeRunRecord: {
            agentTurnId?: string;
            attempt: number;
            createdAt: string;
            durationMs?: number;
            errorMessage?: string;
            /** @enum {string} */
            executorType: "agent" | "ts" | "human";
            /** @enum {string} */
            finalAction?: "pipeline_next" | "pipeline_prev" | "pipeline_request_input" | "pipeline_fail" | "pipeline_finish" | "human_approve" | "human_respond" | "human_revise" | "human_reject" | "human_retry" | "human_finish" | "human_cancel" | "system_fallback" | "system_loop_breaker" | "system_settled";
            finishedAt?: string;
            humanWait?: components["schemas"]["PipelineHumanWait"];
            id?: number;
            inputContext: {
                [key: string]: unknown;
            };
            nextPollAt?: string;
            nodeId: string;
            nodeRunId: string;
            outputSummary?: string;
            pendingDecision?: {
                /** @enum {string} */
                action: "pipeline_next" | "pipeline_prev" | "pipeline_request_input" | "pipeline_fail" | "pipeline_finish" | "human_approve" | "human_respond" | "human_revise" | "human_reject" | "human_retry" | "human_finish" | "human_cancel" | "system_fallback" | "system_loop_breaker" | "system_settled";
                context: {
                    artifacts?: string[];
                    content?: string;
                    data?: {
                        [key: string]: unknown;
                    };
                    feedback?: string;
                    fields?: ({
                        allowOther?: boolean;
                        defaultValue?: string;
                        description?: string;
                        label: string;
                        name: string;
                        options: string[];
                        required?: boolean;
                        /** @enum {string} */
                        type: "select";
                    } | {
                        defaultValue?: string[];
                        description?: string;
                        label: string;
                        name: string;
                        options: string[];
                        required?: boolean;
                        /** @enum {string} */
                        type: "multi_select";
                    } | {
                        defaultValue?: string;
                        description?: string;
                        label: string;
                        name: string;
                        placeholder?: string;
                        required?: boolean;
                        /** @enum {string} */
                        type: "text";
                    } | {
                        defaultValue?: string;
                        description?: string;
                        label: string;
                        name: string;
                        placeholder?: string;
                        required?: boolean;
                        /** @enum {string} */
                        type: "textarea";
                    } | {
                        defaultValue?: number;
                        description?: string;
                        integer?: boolean;
                        label: string;
                        max?: number;
                        min?: number;
                        name: string;
                        placeholder?: string;
                        required?: boolean;
                        /** @enum {string} */
                        type: "number";
                    } | {
                        defaultValue?: boolean;
                        description?: string;
                        label: string;
                        name: string;
                        required?: boolean;
                        /** @enum {string} */
                        type: "boolean";
                    })[];
                    humanNote?: string;
                    metadata?: {
                        [key: string]: unknown;
                    };
                    question?: string;
                    reason?: string;
                    summary?: string;
                    targetNodeId?: string;
                    values?: {
                        [key: string]: unknown;
                    };
                };
                turnId?: string;
            };
            pipelineId: string;
            pollCount: number;
            projectId: string;
            reminderSent: boolean;
            runId: string;
            sequence: number;
            sessionId?: string;
            startedAt?: string;
            /** @enum {string} */
            status: "queued" | "running" | "waiting" | "waiting_human" | "completed" | "failed" | "cancelled";
            stepState: {
                asks?: {
                    [key: string]: unknown;
                };
                steps?: {
                    [key: string]: unknown;
                };
                waits?: {
                    [key: string]: unknown;
                };
            };
            traceparent?: string;
            triggeredByRecordId?: string;
            updatedAt: string;
        };
        PipelineNodeSnapshot: {
            allowFinish: boolean;
            allowPrev: boolean;
            /** @enum {string} */
            executor: "agent" | "ts" | "human";
            fields?: ({
                allowOther?: boolean;
                defaultValue?: string;
                description?: string;
                label: string;
                name: string;
                options: string[];
                required?: boolean;
                /** @enum {string} */
                type: "select";
            } | {
                defaultValue?: string[];
                description?: string;
                label: string;
                name: string;
                options: string[];
                required?: boolean;
                /** @enum {string} */
                type: "multi_select";
            } | {
                defaultValue?: string;
                description?: string;
                label: string;
                name: string;
                placeholder?: string;
                required?: boolean;
                /** @enum {string} */
                type: "text";
            } | {
                defaultValue?: string;
                description?: string;
                label: string;
                name: string;
                placeholder?: string;
                required?: boolean;
                /** @enum {string} */
                type: "textarea";
            } | {
                defaultValue?: number;
                description?: string;
                integer?: boolean;
                label: string;
                max?: number;
                min?: number;
                name: string;
                placeholder?: string;
                required?: boolean;
                /** @enum {string} */
                type: "number";
            } | {
                defaultValue?: boolean;
                description?: string;
                label: string;
                name: string;
                required?: boolean;
                /** @enum {string} */
                type: "boolean";
            })[];
            /** @enum {string} */
            gate: "auto" | "manual";
            id: string;
            maxLoops: number;
            name: string;
            prevTargets: string[];
        };
        PipelineProposal: {
            /** @enum {string} */
            action: "next";
            fields?: ({
                allowOther?: boolean;
                defaultValue?: string;
                description?: string;
                label: string;
                name: string;
                options: string[];
                required?: boolean;
                /** @enum {string} */
                type: "select";
            } | {
                defaultValue?: string[];
                description?: string;
                label: string;
                name: string;
                options: string[];
                required?: boolean;
                /** @enum {string} */
                type: "multi_select";
            } | {
                defaultValue?: string;
                description?: string;
                label: string;
                name: string;
                placeholder?: string;
                required?: boolean;
                /** @enum {string} */
                type: "text";
            } | {
                defaultValue?: string;
                description?: string;
                label: string;
                name: string;
                placeholder?: string;
                required?: boolean;
                /** @enum {string} */
                type: "textarea";
            } | {
                defaultValue?: number;
                description?: string;
                integer?: boolean;
                label: string;
                max?: number;
                min?: number;
                name: string;
                placeholder?: string;
                required?: boolean;
                /** @enum {string} */
                type: "number";
            } | {
                defaultValue?: boolean;
                description?: string;
                label: string;
                name: string;
                required?: boolean;
                /** @enum {string} */
                type: "boolean";
            })[];
            recordId?: string;
        } | {
            /** @enum {string} */
            action: "prev";
            loop: {
                count: number;
                edge: string;
                max: number;
            };
            recordId: string;
            targetNodeId: string;
        };
        PipelineRevisionRecord: {
            createdAt: string;
            id?: number;
            nodesSnapshot: components["schemas"]["PipelineNodeSnapshot"][];
            pipelineId: string;
            projectId: string;
            topologyHash: string;
            version: number;
        } | null;
        PipelineRunOutcome: {
            /** @enum {string} */
            action: "pipeline_next" | "pipeline_prev" | "pipeline_request_input" | "pipeline_fail" | "pipeline_finish" | "human_approve" | "human_respond" | "human_revise" | "human_reject" | "human_retry" | "human_finish" | "human_cancel" | "system_fallback" | "system_loop_breaker" | "system_settled";
            actorId?: string;
            /** @enum {string} */
            actorType: "agent" | "ts" | "human" | "system";
            at: string;
            /** @enum {string} */
            kind: "completed" | "finished" | "cancelled";
            nodeId: string;
            reason?: string;
            summary: string;
        };
        PipelineRunRecord: {
            activeNodeRunId?: string;
            branchName?: string;
            createdAt: string;
            createdBy: string;
            currentNodeId: string;
            data: {
                [key: string]: unknown;
            };
            description?: string;
            externalKey?: string;
            externalUrl?: string;
            finishedAt?: string;
            id?: number;
            latestNodeOutputs: {
                [key: string]: {
                    /** @enum {string} */
                    action: "pipeline_next" | "pipeline_prev" | "pipeline_request_input" | "pipeline_fail" | "pipeline_finish" | "human_approve" | "human_respond" | "human_revise" | "human_reject" | "human_retry" | "human_finish" | "human_cancel" | "system_fallback" | "system_loop_breaker" | "system_settled";
                    attempt: number;
                    createdAt: string;
                    nodeId: string;
                    recordId: string;
                    summary: string;
                };
            };
            loopCounts: {
                [key: string]: number;
            };
            metadata: {
                [key: string]: unknown;
            };
            outcome?: components["schemas"]["PipelineRunOutcome"];
            pipelineId: string;
            pipelineVersion: number;
            projectId: string;
            runId: string;
            stateVersion: number;
            /** @enum {string} */
            status: "queued" | "running" | "waiting" | "waiting_human" | "failed" | "settling" | "completed" | "cancelled";
            statusSummary?: string;
            title: string;
            updatedAt: string;
            workspacePath?: string;
            /** @enum {string} */
            workspaceStatus: "none" | "active" | "cleaned";
        };
        PipelineSummaryWithVersions: {
            activeVersions: {
                activeRunCount: number;
                nodes: components["schemas"]["PipelineNodeSnapshot"][];
                totalRunCount: number;
                version: number;
            }[];
            currentTopologyHash: string;
            currentVersion: number;
            description?: string;
            enabled: boolean;
            entryInputSchema?: {
                [key: string]: unknown;
            };
            id: string;
            name: string;
            nodes: components["schemas"]["PipelineNodeSnapshot"][];
        };
        ProjectHook: {
            description?: string;
            id: string;
            name: string;
            path: string;
        };
        ProjectListener: {
            description?: string;
            id: string;
            name: string;
            on: string[];
            stats: {
                delivered: number;
                dropped: number;
                failed: number;
                lastDeliveredAt?: string;
                lastError?: {
                    at: string;
                    message: string;
                };
                skipped: number;
            };
            where?: {
                [key: string]: string | string[];
            };
        };
        ProjectMetrics: {
            byModel: {
                cacheHitRate: number | null;
                cacheReadTokens: number;
                cacheWriteTokens: number;
                inputTokens: number;
                model: string;
                outputTokens: number;
                reasoningTokens: number;
                totalTokens: number;
                turnCount: number;
            }[];
            bySource: {
                sessionCount: number;
                source: string;
                totalTokens: number;
                turnCount: number;
            }[];
            daily: {
                cacheHitRate: number | null;
                cacheReadTokens: number;
                cacheWriteTokens: number;
                date: string;
                inputTokens: number;
                outputTokens: number;
                pipelineCompleted: number;
                pipelineFailed: number;
                reasoningTokens: number;
                taskFailed: number;
                taskSuccess: number;
                totalTokens: number;
                turnCount: number;
            }[];
            days: number;
            generatedAt: string;
            /** @enum {string} */
            range: "7d" | "14d" | "30d";
            since: string;
            summary: {
                cacheHitRate: number | null;
                cacheReadTokens: number;
                cacheWriteTokens: number;
                inputTokens: number;
                outputTokens: number;
                pipelineCompleted: number;
                pipelineFailed: number;
                pipelineTotal: number;
                reasoningTokens: number;
                taskFailed: number;
                taskSuccess: number;
                taskSuccessRate: number | null;
                taskTotal: number;
                totalTokens: number;
                turnCount: number;
            };
            tz: string;
        };
        ProjectOverview: {
            attention: {
                failedPipelineRuns: {
                    createdAt: string;
                    currentNodeId: string;
                    pipelineId: string;
                    pipelineVersion: number;
                    runId: string;
                    /** @enum {string} */
                    status: "queued" | "running" | "waiting" | "waiting_human" | "failed" | "settling" | "completed" | "cancelled";
                    statusSummary?: string;
                    title: string;
                    updatedAt: string;
                }[];
                failedTaskExecutions: {
                    durationMs?: number;
                    errorMessage?: string;
                    executionId: string;
                    startedAt?: string;
                    /** @enum {string} */
                    status: "success" | "failed" | "skipped_overlapping" | "timeout";
                    taskId: string;
                    taskKey: string;
                }[];
                waitingHumanRuns: {
                    createdAt: string;
                    currentNodeId: string;
                    pipelineId: string;
                    pipelineVersion: number;
                    runId: string;
                    /** @enum {string} */
                    status: "queued" | "running" | "waiting" | "waiting_human" | "failed" | "settling" | "completed" | "cancelled";
                    statusSummary?: string;
                    title: string;
                    updatedAt: string;
                }[];
            };
            generatedAt: string;
            live: {
                activePipelineNodes: {
                    /** @enum {string} */
                    executorType: "agent" | "ts" | "human";
                    nextPollAt?: string;
                    nodeId: string;
                    nodeRunId: string;
                    pipelineId: string;
                    runId: string;
                    runTitle?: string;
                    startedAt?: string;
                    /** @enum {string} */
                    status: "queued" | "running" | "waiting" | "waiting_human" | "completed" | "failed" | "cancelled";
                    updatedAt: string;
                }[];
                activeSessions: {
                    externalChannel?: string;
                    lastActiveAt: string;
                    model?: string;
                    runtime?: string;
                    sessionId: string;
                    source?: string;
                    /** @enum {string} */
                    status: "active" | "idle" | "suspended" | "closing" | "closed" | "archived" | "failed";
                    title?: string;
                }[];
                upcomingJobs: {
                    delayMinutes: number;
                    jobId: string;
                    name: string;
                    sessionId: string;
                    triggerAt: string;
                }[];
            };
            pipelines: {
                cancelled: number;
                completed: number;
                failed: number;
                running: number;
                settling: number;
                total: number;
                waiting: number;
                waitingHuman: number;
            };
            scheduledJobs: {
                pending: number;
            };
            sessions: {
                active: number;
                archived: number;
                idle: number;
                suspended: number;
                total: number;
            };
            tasks: {
                enabled: number;
                total: number;
            };
        };
        ProjectRouting: {
            displayName?: string;
            jiraProjectKeys?: string[];
            keywords?: string[];
            projectId: string;
            routingHints?: string[];
            summary?: string;
        };
        ProjectSkill: {
            description?: string;
            dirPath?: string;
            id?: string;
            metadata?: {
                [key: string]: unknown;
            };
            name: string;
            path?: string;
            skillFilePath?: string;
            source?: string;
        };
        ProjectSummary: components["schemas"]["ProjectRouting"] & {
            /** @description Configured repository URL */
            repository?: string;
            runtime: {
                model?: string;
                /** @enum {string} */
                reasoningEffort?: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                type: string;
            };
        };
        ProjectTool: {
            description: string;
            inputSchema: {
                [key: string]: unknown;
            };
            name: string;
            overridesBuiltin: boolean;
            /** @enum {string} */
            source: "builtin" | "project" | "extension";
        };
        RuntimeCatalogEntry: {
            defaultModel?: string;
            defaultReasoningEfforts?: string[];
            description?: string;
            displayName?: string;
            internal?: boolean;
            models?: components["schemas"]["RuntimeModel"][];
            name?: string;
            /** @description Runtime adapter identifier (e.g. codex, claude, pi, acp) */
            type: string;
        };
        RuntimeModel: {
            contextWindow?: number;
            defaultReasoningEffort?: string;
            displayName?: string;
            id: string;
            provider?: string;
            reasoningEfforts?: string[];
        };
        ScheduledJobRecord: {
            createdAt?: string;
            delayMinutes: number;
            finishedAt?: string;
            id?: number;
            jobId: string;
            metadata: {
                [key: string]: unknown;
            };
            name: string;
            projectId: string;
            prompt: string;
            resultSummary?: string;
            sessionId: string;
            /** @description 0=COMPLETED, 1=PENDING, 2=RUNNING, 3=CANCELLED, 4=ABANDONED */
            status: number;
            triggerAt: string;
            updatedAt?: string;
        };
        SessionRoute: {
            configRevision: number;
            createdAt?: string;
            cursors?: {
                [key: string]: number;
            };
            deletedAt?: number;
            externalChannel?: string;
            externalConversationId?: string;
            externalThreadId?: string;
            id?: number;
            lastActiveAt: string;
            metadata?: {
                [key: string]: unknown;
            };
            model?: string;
            projectId: string;
            projectRuntimeId: string;
            reasoningEffort?: string;
            runtime?: string;
            runtimeSessionId: string | null;
            sessionId: string;
            source?: string;
            /** @enum {string} */
            status: "active" | "idle" | "suspended" | "closing" | "closed" | "archived" | "failed";
            title?: string;
            updatedAt?: string;
            workspacePath?: string;
        };
        SessionUsageSummary: {
            cacheReadTokens: number;
            cacheWriteTokens: number;
            contextUsedTokens?: number;
            contextWindowTokens?: number;
            inputTokens: number;
            lastModel?: string;
            outputTokens: number;
            reasoningTokens: number;
            totalTokens: number;
            turnCount: number;
        } | null;
        TaskExecutionLogRecord: {
            createdAt: string;
            executionId: string;
            fields?: {
                [key: string]: unknown;
            };
            id?: number;
            /** @enum {string} */
            level: "debug" | "info" | "warn" | "error";
            message: string;
            projectId: string;
            sequence: number;
            taskKey: string;
        };
        TaskExecutionRecord: {
            actionsSummary?: {
                [key: string]: unknown;
            };
            createdAt?: string;
            durationMs?: number;
            errorMessage?: string;
            executionId: string;
            finishedAt?: string;
            id?: number;
            projectId: string;
            sessionId?: string;
            startedAt?: string;
            stateAfter?: {
                [key: string]: unknown;
            };
            stateBefore?: {
                [key: string]: unknown;
            };
            /** @enum {string} */
            status: "success" | "failed" | "skipped_overlapping" | "timeout";
            taskId: string;
            taskKey: string;
            /** @enum {string} */
            taskType: "project_task" | "scheduled_job";
            turnId?: string;
        };
        TaskWithSchedule: {
            cron: string;
            description?: string;
            enabled: boolean;
            executor?: string;
            filePath: string;
            isScheduled: boolean;
            name: string;
            nextRun: string | null;
            projectId: string;
            promptTemplate: string;
            runtime?: {
                model?: string;
                /** @enum {string} */
                reasoningEffort?: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                type?: string;
            };
            /** @enum {string} */
            sourceFormat?: "markdown" | "typescript";
            taskId: string;
            taskKey: string;
            timeoutMs?: number;
            timezone?: string;
            type?: string;
        };
        ToolExecutionRecord: {
            createdAt?: string;
            durationMs: number;
            errorMessage?: string;
            executionId: string;
            id?: string | number;
            ownerId?: string;
            /**
             * @description Kind of the task execution or pipeline node run the session works for
             * @enum {string}
             */
            ownerKind?: "session" | "task" | "pipeline" | "pipeline_cleanup" | "hook" | "listener" | "extension";
            parameters: {
                [key: string]: unknown;
            };
            projectId: string;
            result?: unknown;
            sessionId: string;
            /** @enum {string} */
            status: "success" | "failure";
            toolName: string;
            turnId?: string;
        };
        TurnRecord: {
            createdAt: string;
            error?: string;
            finishedAt?: string;
            id: string;
            input: string;
            output?: string;
            runtimeTurnId?: string;
            sessionId: string;
            startedAt?: string;
            /** @enum {string} */
            status: "queued" | "in_progress" | "completed" | "failed" | "interrupted";
            usage?: {
                byModel?: {
                    cacheReadTokens: number;
                    cacheWriteTokens: number;
                    inputTokens: number;
                    model: string;
                    outputTokens: number;
                    provider?: string;
                    reasoningTokens: number;
                    totalTokens: number;
                }[];
                cacheReadTokens: number;
                cacheWriteTokens: number;
                contextUsedTokens?: number;
                contextWindowTokens?: number;
                inputTokens: number;
                model?: string;
                outputTokens: number;
                reasoningTokens: number;
                totalTokens: number;
            };
        };
    };
    responses: {
        /** @description Invalid request parameters or payload */
        BadRequest: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
        /** @description Operation conflicts with current resource state */
        Conflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
        /** @description Operation not permitted on this resource */
        Forbidden: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
        /** @description Requested resource was not found */
        NotFound: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
        /** @description Missing or invalid Bearer API token */
        Unauthorized: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
    };
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export type operations = Record<string, never>;
