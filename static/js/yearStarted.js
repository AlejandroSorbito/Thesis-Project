// Year started in service (profiles.year_started, supabase/year_started.sql).
// Years in service is worked out from it instead of being typed.

window.YEAR_STARTED_MIN = 1950;

window.yearsInServiceFrom = function (yearStarted) {
    const year = Number(yearStarted);
    if (!Number.isInteger(year)) return null;
    return Math.max(0, new Date().getFullYear() - year);
};

// "2015 (11 years in service)", or the older typed value if no year is set yet.
window.yearStartedLabel = function (profile) {
    if (!profile) return null;
    const year = Number(profile.year_started);
    if (Number.isInteger(year) && year > 0) {
        const years = window.yearsInServiceFrom(year);
        return `${year} (${years} ${years === 1 ? 'year' : 'years'} in service)`;
    }
    const typed = profile.years_in_service;
    if (typed !== null && typed !== undefined && typed !== '') {
        return `${typed} ${Number(typed) === 1 ? 'year' : 'years'} in service (year started not set)`;
    }
    return null;
};

// The value to put in a "Year started" input: the saved year, or one worked
// out from the older years-in-service value.
window.yearStartedInputValue = function (profile) {
    if (!profile) return '';
    if (profile.year_started) return String(profile.year_started);
    const typed = Number(profile.years_in_service);
    if (profile.years_in_service !== null && profile.years_in_service !== undefined && profile.years_in_service !== '' && Number.isFinite(typed)) {
        return String(new Date().getFullYear() - typed);
    }
    return '';
};

// Reads a "Year started" input. Returns { year } (null when blank) or { error }.
window.readYearStarted = function (input) {
    const text = String(input?.value ?? '').trim();
    if (!text) return { year: null };
    const year = Number(text);
    const thisYear = new Date().getFullYear();
    if (!/^\d{4}$/.test(text) || year < window.YEAR_STARTED_MIN || year > thisYear) {
        return { error: `Year started must be a year from ${window.YEAR_STARTED_MIN} to ${thisYear}.` };
    }
    return { year };
};

// Sets the max on every year-started input to the current year.
document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('input[data-year-started]').forEach((input) => {
        input.min = String(window.YEAR_STARTED_MIN);
        input.max = String(new Date().getFullYear());
    });
});
