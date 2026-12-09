sap.ui.define([
  "sap/ui/core/mvc/Controller",
  "sap/ui/model/json/JSONModel",
  "sap/m/MessageToast",
  "sap/ui/Device",
  "teamapp/teamapp/model/api"
], (Controller, JSONModel, MessageToast, Device, api) => {
  "use strict";

  // text = i18n key. route = route in manifest.json (nog niet bestaand = "coming soon").
  const MENU = {
    Employee: [
      { key: "myAbsences", text: "menuMyAbsences", icon: "sap-icon://calendar", route: "RouteMyAbsences" },
      { key: "teamCalendar", text: "menuTeamCalendar", icon: "sap-icon://appointment-2", route: "RouteTeamCalendar" },
    ],
    LeadEmployee: [
      { key: "projects", text: "projectsTitle", icon: "sap-icon://project-definition-triangle", route: "RouteProjects" },
      { key: "teamCalendar", text: "menuTeamCalendar", icon: "sap-icon://appointment-2", route: "RouteTeamCalendar" },
    ],
    HR: [
      { key: "hrAbsences", text: "hrAbsences.title", icon: "sap-icon://request", route: "RouteHRAbsences" },
      { key: "employees", text: "menuEmployees", icon: "sap-icon://employee-lookup", route: "RouteEmployees" },
      { key: "projects", text: "projectsTitle", icon: "sap-icon://project-definition-triangle", route: "RouteProjects" },
      { key: "teamCalendar", text: "menuTeamCalendar", icon: "sap-icon://appointment-2", route: "RouteTeamCalendar" }
    ],
    Admin: [
      { key: "employees", text: "menuEmployees", icon: "sap-icon://employee-lookup", route: "RouteEmployees" },
      { key: "adminSettings", text: "settings.title", icon: "sap-icon://action-settings", route: "RouteAdminSettings" },
    ]
  };

  // Elke rol krijgt zijn eigen items + de Employee-items
  const ROLE_ORDER = ["HR", "Admin", "LeadEmployee", "Employee"];
  const RANGE_SET = Device.media.RANGESETS.SAP_STANDARD;
  return Controller.extend("teamapp.teamapp.controller.App", {

    onInit() {
      this.getView().setModel(new JSONModel({ items: [] }), "menu");

      const router = this.getOwnerComponent().getRouter();
      router.attachRouteMatched(this._refreshMenu, this);
      this._onMediaChange(Device.media.getCurrentRange(RANGE_SET));
      Device.media.attachHandler(this._onMediaChange, this, RANGE_SET);
    },

    onExit() {
      Device.media.detachHandler(this._onMediaChange, this, RANGE_SET);
    },

    _onMediaChange(range) {
      const phone = range.name === "Phone";
      document.body.classList.toggle("sapUiSizeCompact", !phone);
      if (phone) this.byId("toolPage").setSideExpanded(false);
    },

    async _refreshMenu(oEvent) {
      const routeName = oEvent.getParameter("name");
      const i18n = this.getOwnerComponent().getModel("i18n").getResourceBundle();

      let user;
      try {
        user = await this.getOwnerComponent().getSessionPromise();
      } catch (error) {
        if (!api.isAuthenticationRequired(error)) {
          MessageToast.show(i18n.getText("sessionLoadFailed"));
        }
        return;
      }
      if (!user) return;

      const roles = ROLE_ORDER.filter(role => user.roles.includes(role));
      const items = [];
      // Eigen rol eerst, daarna Employee
      const effectiveRoles = roles.includes("LeadEmployee")
        ? [...roles, "Employee"]
        : roles;
      effectiveRoles.forEach(role => {
        (MENU[role] || []).forEach(item => {
          if (!items.some(i => i.key === item.key)) {
            items.push({ ...item, text: i18n.getText(item.text) });
          }
        });
      });

      this.getView().getModel("menu").setProperty("/items", items);

      // Selectie laten meebewegen met de huidige pagina
      const routeToKey = {
        RouteHRDashboard: "hrAbsences",
        RouteHRAbsences: "hrAbsences",
        RouteHRAbsenceDetail: "hrAbsences",
        RouteMyAbsences: "myAbsences",
        RouteSubmitAbsence: "myAbsences",
        RouteEmployeeCalendar: items.some(item => item.key === "employees") ? "employees" : "teamCalendar",
        RouteTeamOverview: "teamCalendar",
        RouteMyTeams: "projects",
        RouteTeamDetail: "projects",
        RouteTeamPlanning: "projects",
        RouteTeamCalendar: "teamCalendar",
        RouteProjects: "projects",
        RouteProject: "projects",
        RouteEmployees: "employees",
        RouteEmployeeDetail: "employees",
        RouteAdminSettings: "adminSettings"
      };
      const selectedKey = routeToKey[routeName];
      if (selectedKey) {
        setTimeout(() => this.byId("menuList").setSelectedKey(selectedKey), 0);
      }

    },

    onToggleMenu() {
      const toolPage = this.byId("toolPage");
      toolPage.setSideExpanded(!toolPage.getSideExpanded());
    },

    async onItemSelect(oEvent) {
      const key = oEvent.getParameter("item").getKey();
      const router = this.getOwnerComponent().getRouter();
      const redirect = `${window.location.pathname}${window.location.hash}`;
      if (key === "signIn") {
        const isLocalDevelopment = await this._hasLocalAuth();
        const signInUrl = isLocalDevelopment
          ? `/local-auth/login?redirect=${encodeURIComponent(redirect)}`
          : "/teamapp/index.html";

        window.location.assign(signInUrl);
        return;
      }

      if (key === "signOut") {
        const isLocalDevelopment = await this._hasLocalAuth();
        const logoutUrl = isLocalDevelopment
          ? `/local-auth/logout?redirect=${encodeURIComponent(redirect)}`
          : "/do/logout";

        window.location.assign(logoutUrl);
        return;
      }

      const item = this.getView().getModel("menu").getProperty("/items")
        .find(i => i.key === key);

      if (item && router.getRoute(item.route)) {
        router.navTo(item.route, item.params);
        this._onMediaChange(Device.media.getCurrentRange(RANGE_SET));
      } else {
        const i18n = this.getOwnerComponent().getModel("i18n").getResourceBundle();
        MessageToast.show(i18n.getText("menuComingSoon"));
      }
    },

    async _hasLocalAuth() {
      try {
        const response = await fetch("/local-auth/status", {
          credentials: "include"
        });
        return response.status === 204;
      } catch {
        return false;
      }
    }
  });
});
