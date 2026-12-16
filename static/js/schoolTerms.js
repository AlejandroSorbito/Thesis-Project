// Trimester calendar on the admin dashboard (supabase/school_terms.sql).
// Teachers' class program uploads lock by these dates.
(() => {
    const SCHOOL_DAYS_PER_TERM = 67;
    const $ = (id) => document.getElementById(id);

    // Dates are handled as YYYY-MM-DD strings in local time.
    const toDate = (text) => new Date(`${text}T00:00:00`);
    const toText = (date) => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
    const isWeekday = (date) => date.getDay() !== 0 && date.getDay() !== 6;

    function weekdaysBetween(start, end) {
        let count = 0;
        for (const day = toDate(start); day <= toDate(end); day.setDate(day.getDate() + 1)) {
            if (isWeekday(day)) count += 1;
        }
        return count;
    }

    // The date that is the given number of weekdays from start (start counts if it is one).
    function addWeekdays(start, count) {
        const day = toDate(start);
        while (!isWeekday(day)) day.setDate(day.getDate() + 1);
        for (let left = count - 1; left > 0;) {
            day.setDate(day.getDate() + 1);
            if (isWeekday(day)) left -= 1;
        }
        return toText(day);
    }

    function nextWeekday(text) {
        const day = toDate(text);
        do { day.setDate(day.getDate() + 1); } while (!isWeekday(day));
        return toText(day);
    }

    function input(term, edge) {
        return $(`term${term}${edge}`);
    }

    function setMessage(text, kind = '') {
        const message = $('termsMessage');
        message.textContent = text;
        message.className = `terms-message${kind ? ` is-${kind}` : ''}`;
    }

    function updateDayCounts() {
        [1, 2, 3].forEach((term) => {
            const start = input(term, 'Start').value;
            const end = input(term, 'End').value;
            $(`term${term}Days`).textContent = start && end && end >= start
                ? `${weekdaysBetween(start, end)} weekdays`
                : '';
        });
    }

    function fillYearChoices() {
        const select = $('termsSchoolYear');
        const current = Number(window.currentSchoolYear().slice(0, 4));
        [current - 1, current, current + 1].forEach((year) => select.add(new Option(`SY ${year}-${year + 1}`, `${year}-${year + 1}`)));
        select.value = `${current}-${current + 1}`;
    }

    let loadId = 0; // a slow answer for an earlier school year is ignored

    function setDatesDisabled(disabled) {
        [1, 2, 3].forEach((term) => ['Start', 'End'].forEach((edge) => { input(term, edge).disabled = disabled; }));
        $('termsSuggestBtn').disabled = disabled;
        $('termsSaveBtn').disabled = disabled;
    }

    async function load() {
        const id = ++loadId;
        const schoolYear = $('termsSchoolYear').value;
        setMessage('Loading...');
        // The dates on screen belong to the year shown before; never save them to this one.
        setDatesDisabled(true);
        [1, 2, 3].forEach((term) => {
            input(term, 'Start').value = '';
            input(term, 'End').value = '';
            $(`term${term}Assessment`).checked = false;
            $(`term${term}Assessment`).disabled = true;
        });
        updateDayCounts();
        const { data, error } = await window.supabaseClient
            .from('school_terms')
            .select('term, starts_on, ends_on')
            .eq('school_year', schoolYear);
        if (id !== loadId) return;
        [1, 2, 3].forEach((term) => {
            const row = (data || []).find((r) => r.term === term);
            input(term, 'Start').value = row?.starts_on || '';
            input(term, 'End').value = row?.ends_on || '';
        });
        updateDayCounts();
        await loadAssessmentSwitches(schoolYear, data || [], id);
        if (id !== loadId) return;
        if (error) {
            const missing = /school_terms|does not exist|schema cache/i.test(error.message || '');
            setMessage(missing ? 'The trimester calendar is not set up yet. Run supabase/school_terms.sql in Supabase.' : `Could not load the trimester dates: ${error.message}. Click Refresh to try again.`, 'error');
            return; // the dates stay locked, so saved ones aren't overwritten unseen
        }
        setDatesDisabled(false);
        setMessage(data?.length
            ? `Saved. Uploads lock by these dates for SY ${schoolYear}.`
            : `No dates set for SY ${schoolYear} yet, so class program uploads are not locked.`);
    }

    // Whether teachers can take the assessment in each trimester
    // (supabase/assessment_terms.sql). Open unless an admin closed it.
    async function loadAssessmentSwitches(schoolYear, savedTerms, id) {
        const { data, error } = await window.supabaseClient
            .from('assessment_terms')
            .select('term, is_open')
            .eq('school_year', schoolYear);
        if (id !== loadId) return;
        [1, 2, 3].forEach((term) => {
            const box = $(`term${term}Assessment`);
            const saved = savedTerms.some((row) => row.term === term);
            box.checked = saved && !error && (data?.find((row) => row.term === term)?.is_open ?? true);
            box.disabled = !saved || Boolean(error);
            box.parentElement.title = error ? 'Run supabase/assessment_terms.sql in Supabase first.'
                : saved ? '' : 'Save this school year\'s dates first.';
        });
    }

    async function switchAssessment(term) {
        const box = $(`term${term}Assessment`);
        const schoolYear = $('termsSchoolYear').value;
        const open = box.checked;
        box.disabled = true;
        $('termsSchoolYear').disabled = true;
        const { error } = await window.supabaseClient.rpc('admin_set_assessment_open', {
            p_school_year: schoolYear, p_term: term, p_open: open
        });
        $('termsSchoolYear').disabled = false;
        box.disabled = false;
        if (error) {
            box.checked = !open;
            setMessage(`Could not change the assessment: ${error.message}`, 'error');
            return;
        }
        window.logActivity?.(open ? 'assessment.open' : 'assessment.close', `Trimester ${term}, SY ${schoolYear}`);
        setMessage(open
            ? `The assessment is open for Trimester ${term}, SY ${schoolYear}.`
            : `The assessment is closed for Trimester ${term}, SY ${schoolYear}. Teachers cannot submit it until you open it again.`);
    }

    function suggest() {
        const opening = input(1, 'Start').value;
        if (!opening) {
            setMessage('Enter the first day of classes (Trimester 1 start) first.', 'error');
            input(1, 'Start').focus();
            return;
        }
        let start = opening;
        [1, 2, 3].forEach((term) => {
            const end = addWeekdays(start, SCHOOL_DAYS_PER_TERM);
            input(term, 'Start').value = term === 1 ? opening : start;
            input(term, 'End').value = end;
            start = nextWeekday(end);
        });
        updateDayCounts();
        setMessage(`Suggested: ${SCHOOL_DAYS_PER_TERM} weekdays per trimester. Move the dates for holidays, breaks and class suspensions, then save.`);
    }

    async function save(event) {
        event.preventDefault();
        const schoolYear = $('termsSchoolYear').value;
        const rows = [1, 2, 3].map((term) => ({
            school_year: schoolYear,
            term,
            starts_on: input(term, 'Start').value,
            ends_on: input(term, 'End').value
        }));
        const empty = rows.find((row) => !row.starts_on || !row.ends_on);
        if (empty) {
            setMessage(`Enter both dates for Trimester ${empty.term}.`, 'error');
            return;
        }
        const backwards = rows.find((row) => row.ends_on < row.starts_on);
        if (backwards) {
            setMessage(`Trimester ${backwards.term} ends before it starts.`, 'error');
            return;
        }
        const button = $('termsSaveBtn');
        button.disabled = true;
        $('termsSchoolYear').disabled = true;
        // All three are replaced together (admin_set_school_terms).
        const { error } = await window.supabaseClient.rpc('admin_set_school_terms', {
            p_school_year: schoolYear,
            p_terms: rows.map(({ term, starts_on, ends_on }) => ({ term, starts_on, ends_on }))
        });
        button.disabled = false;
        $('termsSchoolYear').disabled = false;
        if (error) {
            setMessage(`Could not save: ${error.message}`, 'error');
            return;
        }
        window.logActivity?.('terms.save', `SY ${schoolYear}`);
        await load();
    }

    document.addEventListener('DOMContentLoaded', () => {
        if (!$('termsForm')) return;
        fillYearChoices();
        $('termsSchoolYear').addEventListener('change', load);
        $('termsSuggestBtn').addEventListener('click', suggest);
        [1, 2, 3].forEach((term) => $(`term${term}Assessment`).addEventListener('change', () => switchAssessment(term)));
        $('termsForm').addEventListener('input', updateDayCounts);
        $('termsForm').addEventListener('submit', save);
        load();
    });
})();
