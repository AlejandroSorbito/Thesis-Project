// Burnout results for principals, without saying whose they are. Everything
// here comes from the functions in supabase/anonymous_burnout.sql, which check
// the caller and hold results back while too few teachers have been assessed.

(function () {
    const FEW_RESULTS = 'Results appear once at least 5 teachers have taken the assessment.';
    const NOT_SET_UP = 'Burnout results are not set up yet. Run supabase/anonymous_burnout.sql in the Supabase SQL editor.';
    const TIER_LABEL = { low: 'Low risk', moderate: 'Moderate risk', high: 'High risk' };

    function problemText(error) {
        const message = error?.message || '';
        if (error?.code === 'PGRST202' || /schema cache|function .* does not exist/i.test(message)) return NOT_SET_UP;
        return message || 'The burnout results could not be loaded. Please try again.';
    }

    async function call(name) {
        try {
            return await window.supabaseClient.rpc(name);
        } catch (err) {
            return { data: null, error: err };
        }
    }

    // What to use when there is nothing to show, with the reason to show instead.
    const unavailable = (note) => ({
        ready: false, note, assessed: null, notAssessed: null,
        averageRisk: null, low: null, moderate: null, high: null, levels: []
    });

    // School totals. note says why there are no results when ready is false;
    // assessed and notAssessed are null only if the totals could not be loaded.
    async function summary() {
        const { data, error } = await call('principal_burnout_summary');
        if (error || !data) return unavailable(problemText(error));
        const counts = { assessed: data.assessed, notAssessed: data.not_assessed };
        if (!data.results_shown) return { ...unavailable(FEW_RESULTS), ...counts };
        return {
            ready: true,
            note: '',
            ...counts,
            averageRisk: Number(data.average_risk),
            low: data.low,
            moderate: data.moderate,
            high: data.high,
            levels: data.workload_levels || []
        };
    }

    // One row per result: report number, scores, risk index and trimester.
    async function reports() {
        const { data, error } = await call('principal_burnout_reports');
        return error ? { reports: [], error: problemText(error) } : { reports: data || [], error: null };
    }

    const termText = (report) => (report.term && report.school_year
        ? `Trimester ${report.term}, SY ${report.school_year}`
        : 'Trimester not set');

    window.schoolBurnout = { FEW_RESULTS, TIER_LABEL, problemText, unavailable, summary, reports, termText };
})();
