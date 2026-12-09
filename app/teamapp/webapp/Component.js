sap.ui.define([
    "sap/ui/core/UIComponent",
    "sap/ui/model/json/JSONModel",
    "sap/m/MessageBox",
    "teamapp/teamapp/model/models",
    "teamapp/teamapp/model/api"
], (UIComponent, JSONModel, MessageBox, models, api) => {
    "use strict";

    return UIComponent.extend("teamapp.teamapp.Component", {
        metadata: {
            manifest: "json",
            interfaces: [
                "sap.ui.core.IAsyncContentCreation"
            ]
        },

        init() {
            // call the base component's init function
            UIComponent.prototype.init.apply(this, arguments);

            // set the device model
            this.setModel(models.createDeviceModel(), "device");
            this.setModel(new JSONModel({
                loggedIn: false,
                displayName: "",
                roles: [],
                state: "loading",
                userId: ""
            }), "session");

            const router = this.getRouter();
            router.getRoute("RouteHRDashboard").attachPatternMatched(() => {
                router.navTo("RouteHRAbsences", {}, true);
            });
            router.getRoute("RouteTeamOverview").attachPatternMatched(() => {
                router.navTo("RouteTeamCalendar", {}, true);
            });
            router.getRoute("RouteHome").attachPatternMatched(() => {
                const roles = this.getModel("session").getProperty("/roles");
                let route = "RouteMyAbsences";
                if (roles.includes("HR")) route = "RouteHRAbsences";
                else if (roles.includes("Admin")) route = "RouteEmployees";
                else if (roles.includes("LeadEmployee")) route = "RouteTeamCalendar";
                router.navTo(route, {}, true);
            });
            this._sessionPromise = this._loadSession().finally(() => router.initialize());
        },

        async _loadSession() {
            const session = this.getModel("session");
            try {
                const user = await api.request("/odata/v4/absence/me()");
                session.setData({
                    loggedIn: true,
                    displayName: `${user.firstName || ""} ${user.lastName || ""}`.trim() || user.userId,
                    roles: user.roles || [],
                    state: "ready",
                    userId: user.userId
                });
                return user;
            } catch (error) {
                if (api.isAuthenticationRequired(error)) {
                    if (await this._redirectToLocalLogin()) {
                        return null;
                    }

                    session.setData({
                        loggedIn: false,
                        displayName: "",
                        roles: [],
                        state: "unauthenticated",
                        userId: "",
                        errorCode: error.code,
                        errorStatus: error.status
                    });
                    MessageBox.error(
                        `Authentication failed: ${error.code} (HTTP ${error.status}). `
                        + "The server returned a login page instead of OData. "
                        + "Select Sign in in the sidebar."
                    );
                    return null;
                }
                session.setProperty("/state", "error");
                throw error;
            }
        },

        async _redirectToLocalLogin() {
            try {
                const response = await fetch("/local-auth/status", {
                    credentials: "include"
                });
                if (response.status !== 204) {
                    return false;
                }

                const redirect = `${window.location.pathname}${window.location.hash}`;
                window.location.assign(`/local-auth/login?redirect=${encodeURIComponent(redirect)}`);
                return true;
            } catch {
                return false;
            }
        },

        getSessionPromise() {
            return this._sessionPromise;
        }
    });
});
