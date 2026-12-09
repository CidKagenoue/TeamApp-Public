sap.ui.define([], () => {
    "use strict";

    const STATE = { INCOMPLETE: "Warning", DRAFT: "Warning", APPROVED: "Success", PENDING: "Warning", CHANGE_PENDING: "Warning", REJECTED: "Error" };
    const ICON = {
        INCOMPLETE: "sap-icon://edit",
        // DRAFT (ziekmelding zonder attest) heet ook "Incomplete": zelfde kleur en icoon als INCOMPLETE
        DRAFT: "sap-icon://edit",
        APPROVED: "sap-icon://accept",
        PENDING: "sap-icon://pending",
        CHANGE_PENDING: "sap-icon://pending",
        REJECTED: "sap-icon://decline",
        WITHDRAWN: "sap-icon://undo",
        CANCELLED: "sap-icon://undo"
    };

    // Vaste volgorde zoals het UI5-patroon "EEE d MMM" (of "d MMM yyyy"); de namen volgen de locale
    function formatDate(value, locale, withYear) {
        const options = withYear
            ? { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }
            : { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" };
        const parts = {};
        for (const part of new Intl.DateTimeFormat(locale, options).formatToParts(new Date(value))) {
            parts[part.type] = part.value;
        }
        return withYear
            ? `${parts.day} ${parts.month} ${parts.year}`
            : `${parts.weekday} ${parts.day} ${parts.month}`;
    }

    return {
        todayIso() {
            return new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Brussels" });
        },

        projectQualification(role, seniority, bundle) {
            return seniority
                ? bundle.getText("projectSeniorityAndRole", [seniority, role])
                : bundle.getText("projectCandidateWithLevel", [role, bundle.getText("projectSeniorityNotSet")]);
        },

        projectStaffRole(role, seniority, qualificationRole, bundle) {
            if (!role) return bundle.getText("projectNoAssignmentRole");
            const qualification = this.projectQualification(qualificationRole || role, seniority, bundle);
            return qualificationRole ? bundle.getText("projectCandidateWithLevel", [role, qualification]) : qualification;
        },

        // Eigen goedgekeurde afwezigheid: blauw met vinkje, nooit groen of rood (CLAUDE.md §4.8)
        statusState(code) {
            return STATE[code] || "None";
        },

        statusIcon(code) {
            return ICON[code] || "";
        },

        // Voorbeeld: "Wed 14 Oct PM – Fri 16 Oct", "Fri 9 Oct AM"
        period(startDate, endDate, startPart, endPart, bundle, locale = "en-GB", withYear = false) {
            if (!startDate || !endDate) {
                return "";
            }
            let from = formatDate(startDate, locale, withYear);
            let to = formatDate(endDate, locale, withYear);

            if (startDate === endDate) {
                if (startPart === "PM") {
                    return from + " " + bundle.getText("partPM");
                }
                if (endPart === "AM") {
                    return from + " " + bundle.getText("partAM");
                }
                return from;
            }

            if (startPart === "PM") {
                from += " " + bundle.getText("partPM");
            }
            if (endPart === "AM") {
                to += " " + bundle.getText("partAM");
            }
            return from + " – " + to;
        },

        // Voorbeeld: "2.5 days", "0.5 day"
        days(value, bundle) {
            if (value === null || value === undefined) {
                return "";
            }
            const number = Number(value);
            return bundle.getText(number <= 1 ? "daysOne" : "daysOther", [number]);
        },

        // Voorbeeld: "6 Oct 2026"
        submitted(createdAt, locale = "en-GB") {
            return createdAt ? formatDate(createdAt, locale, true) : "";
        }
    };
});
