sap.ui.define([], () => {
    "use strict";

    class AuthenticationRequiredError extends Error {
        constructor(status) {
            super(`Authentication is required (HTTP ${status})`);
            this.name = "AuthenticationRequiredError";
            this.code = "AUTH_REQUIRED";
            this.status = status;
        }
    }

    const authenticationRequired = (response) => {
        return new AuthenticationRequiredError(response.status);
    };

    const isAuthenticationResponse = (response) => {
        const contentType = response.headers.get("Content-Type") || "";

        return response.status === 401 || contentType.includes("text/html");
    };

    const parseError = async (response) => {
        try {
            const body = await response.json();
            return body?.error?.message || `Request failed with status ${response.status}`;
        } catch {
            return `Request failed with status ${response.status}`;
        }
    };

    const request = async (url, options = {}) => {
        const response = await fetch(url, {
            ...options,
            credentials: "include",
            headers: {
                Accept: "application/json",
                ...options.headers
            }
        });
        if (isAuthenticationResponse(response)) {
            throw authenticationRequired(response);
        }
        if (!response.ok) {
            throw new Error(await parseError(response));
        }
        if (response.status === 204) {
            return null;
        }
        return response.json();
    };

    async function write(service, path, method, data) {
        const response = await fetch(service + "/", {
            credentials: "include", cache: "no-store", headers: { "X-CSRF-Token": "Fetch", Accept: "application/json" }
        });
        if (isAuthenticationResponse(response)) throw authenticationRequired(response);
        if (!response.ok) throw new Error(await parseError(response));
        const token = response.headers.get("X-CSRF-Token");
        return request(service + "/" + path, {
            method, headers: {
                "Content-Type": "application/json",
                ...(token ? { "X-CSRF-Token": token } : {})
            },
            body: JSON.stringify(data)
        });
    }

    function postAction(service, action, data) {
        return write(service, action, "POST", data);
    }

    return {
        AuthenticationRequiredError,
        authenticationRequired,
        isAuthenticationRequired: (error) => error instanceof AuthenticationRequiredError,
        isAuthenticationResponse,
        request,
        postAction,
        write
    };
});
