// New teacher accounts: approve or decline them (supabase/teacher_approval.sql).
// Used on two dashboards; data-view on #teacherAccountsSection says which.
//   principal  new accounts at their own school. Hidden when there are none.
//   admin      every teacher account, and the only place to remove access. A
//              principal can't: the burnout report that disappeared would show
//              whose it was.
(() => {
    const STATUS = {
        pending: { label: 'Waiting for approval', className: 'is-pending' },
        active: { label: 'Approved', className: 'is-active' },
        declined: { label: 'Declined', className: 'is-declined' },
        revoked: { label: 'Access removed', className: 'is-declined' }
    };
    const PAGE_SIZE = 25;

    let accounts = [];
    let shownLimit = PAGE_SIZE;

    const $ = (id) => document.getElementById(id);
    const isAdmin = () => $('teacherAccountsSection').dataset.view === 'admin';

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    const nameOf = (account) => [account.first_name, account.middle_name, account.last_name].filter(Boolean).join(' ').trim() || 'Unnamed account';
    const dateOf = (value) => new Date(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

    function showMessage(text) {
        $('teacherAccountsList').replaceChildren(el('p', 'teacher-accounts-message', text));
    }

    async function load() {
        const { data, error } = await window.supabaseClient.rpc('teacher_accounts');
        accounts = error ? [] : data || [];
        const waiting = accounts.filter((a) => a.account_status === 'pending').length;
        [['teacherPendingBadge', `${waiting} waiting`], ['teacherPendingNavBadge', String(waiting)]].forEach(([id, text]) => {
            $(id).hidden = waiting === 0;
            $(id).textContent = text;
        });
        if (error) {
            console.error('Could not load teacher accounts:', error.message);
            if (!isAdmin()) return;
            const missing = error.code === 'PGRST202' || /does not exist|schema cache/i.test(error.message || '');
            showMessage(missing
                ? 'Teacher approval is not set up yet. Run supabase/teacher_approval.sql in Supabase.'
                : `Could not load teacher accounts: ${error.message}`);
            return;
        }
        if (!isAdmin()) {
            $('teacherAccountsSection').hidden = !accounts.length;
            $('teacherAccountsNavLink').hidden = !accounts.length;
        }
        render();
    }

    function render() {
        const filter = $('teacherStatusFilter')?.value || 'all';
        const query = ($('teacherAccountSearch')?.value || '').trim().toLowerCase();
        const matching = accounts.filter((a) => {
            const group = a.account_status === 'revoked' ? 'declined' : a.account_status;
            return (filter === 'all' || group === filter)
                && (!query || [nameOf(a), a.email, a.school, a.teacher_code].join(' ').toLowerCase().includes(query));
        });
        if (!matching.length) {
            showMessage(!accounts.length ? 'No teacher accounts yet.'
                : filter === 'pending' && !query ? 'No teachers are waiting for approval.'
                : 'No teacher accounts match.');
            return;
        }
        $('teacherAccountsList').replaceChildren(...matching.slice(0, shownLimit).map(accountRow));
        if (matching.length > shownLimit) {
            const more = el('button', 'teacher-account-btn', `Show more (${matching.length - shownLimit} left)`);
            more.type = 'button';
            more.addEventListener('click', () => { shownLimit += PAGE_SIZE; render(); });
            $('teacherAccountsList').append(more);
        }
    }

    function accountRow(account) {
        const name = nameOf(account);
        const status = STATUS[account.account_status] || STATUS.pending;
        const row = el('div', 'teacher-account');

        const details = el('div', 'teacher-account-details');
        const heading = el('div', 'teacher-account-name');
        heading.append(el('strong', '', name), el('span', `teacher-account-status ${status.className}`, status.label));
        details.append(heading, el('span', 'teacher-account-sub', `${account.email || 'No email'} · Signed up ${dateOf(account.signed_up_at)}`));
        if (account.email_confirmed === false) details.append(el('span', 'teacher-account-sub is-warning', 'Email not confirmed'));
        if (isAdmin()) {
            details.append(el('span', 'teacher-account-sub', `${account.school || 'No school set'} · ${account.principal_name ? `Principal: ${account.principal_name}` : 'No approved principal'}`));
        }
        if (account.decided_at) {
            details.append(el('span', 'teacher-account-sub',
                `${status.label} ${dateOf(account.decided_at)}${account.decided_by_name ? ` by ${account.decided_by_name}` : ''}${account.note ? `. Reason: ${account.note}` : ''}`));
        }

        const actions = el('div', 'teacher-account-actions');
        const add = (label, className, onClick) => {
            const button = el('button', `teacher-account-btn ${className}`, label);
            button.type = 'button';
            button.setAttribute('aria-label', `${label}: ${name}`);
            button.addEventListener('click', () => onClick(button));
            actions.append(button);
        };
        if (account.account_status === 'active') {
            add('Remove access', 'is-danger', () => askReason(row, account, 'revoke'));
        } else {
            if (account.account_status === 'pending') add('Decline', 'is-danger', () => askReason(row, account, 'decline'));
            add('Approve', 'is-primary', async (button) => {
                const school = account.school || 'this school';
                const sure = await window.askConfirm(
                    `Approve ${name} as a teacher at ${school}?\n\nOnly approve someone you know teaches there. They will be able to message the staff, and will be counted in the school's totals.`,
                    { confirmLabel: 'Approve' });
                if (sure) await decide(account, 'approve', null, button);
            });
        }

        row.append(details, actions);
        return row;
    }

    // Asks for the reason inside the row itself.
    function askReason(row, account, action) {
        if (row.querySelector('form')) return;
        const revoking = action === 'revoke';
        const form = el('form', 'teacher-account-reason');
        form.noValidate = true;
        const label = el('label', '', revoking
            ? 'Reason for removing access. The person will see this, and can no longer open Kandili.'
            : 'Reason for declining. The person will see this when they log in.');
        const input = el('textarea');
        input.id = `teacher-reason-${account.id}`;
        input.rows = 2;
        input.maxLength = 500;
        label.htmlFor = input.id;
        const problem = el('p', 'teacher-account-error');
        problem.setAttribute('role', 'alert');
        const buttons = el('div', 'teacher-account-actions');
        const cancel = el('button', 'teacher-account-btn', 'Cancel');
        cancel.type = 'button';
        cancel.addEventListener('click', () => form.remove());
        const submit = el('button', 'teacher-account-btn is-danger-solid', revoking ? 'Remove access' : 'Decline account');
        submit.type = 'submit';
        buttons.append(cancel, submit);
        form.append(label, input, problem, buttons);
        form.addEventListener('submit', (event) => {
            event.preventDefault();
            const reason = input.value.trim();
            problem.textContent = reason ? '' : 'Give a reason.';
            if (reason) decide(account, action, reason, submit);
        });
        row.append(form);
        input.focus();
    }

    async function decide(account, action, reason, button) {
        button.disabled = true;
        const { error } = await window.supabaseClient.rpc('decide_teacher_account', {
            p_teacher_id: account.id, p_action: action, p_note: reason
        });
        button.disabled = false;
        if (error) {
            await window.showMessage(error.message);
            return;
        }
        window.logActivity?.(`teacher.${action}`, `${nameOf(account)}, ${account.school || 'no school'}`);
        await load();
        // The rest of the dashboard counts approved teachers.
        if (isAdmin()) (viewingAllSchools ? loadAllSchoolsConsolidated() : loadSchoolData(currentSelectedSchool));
        else loadPrincipalDashboardData();
    }

    document.addEventListener('DOMContentLoaded', () => {
        const redraw = () => { shownLimit = PAGE_SIZE; render(); };
        $('teacherStatusFilter')?.addEventListener('change', redraw);
        $('teacherAccountSearch')?.addEventListener('input', redraw);
        document.querySelector('.theme-nav__refresh')?.addEventListener('click', load);
        load();
    });
})();
