// Principal Accounts on the admin dashboard: approve, decline, replace or
// remove principals (supabase/principal_approval.sql). A new principal account
// has no access to a school's records until it is approved here.
(() => {
    const STATUS = {
        pending: { label: 'Waiting for approval', className: 'is-pending' },
        active: { label: 'Approved', className: 'is-active' },
        declined: { label: 'Declined', className: 'is-declined' },
        revoked: { label: 'Access removed', className: 'is-declined' }
    };

    let accounts = [];
    let decision = null; // { account, action } while the dialog is open

    const $ = (id) => document.getElementById(id);

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function nameOf(account) {
        return [account.first_name, account.middle_name, account.last_name].filter(Boolean).join(' ').trim() || 'Unnamed account';
    }

    function dateOf(value) {
        return value ? new Date(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
    }

    function showMessage(text) {
        const row = el('tr');
        const cell = el('td', 'principal-accounts-message', text);
        cell.colSpan = 5;
        row.append(cell);
        $('principalAccountsBody').replaceChildren(row);
    }

    async function load() {
        if (!accounts.length) showMessage('Loading principal accounts...');
        const { data, error } = await window.supabaseClient.rpc('admin_principal_accounts');
        accounts = error ? [] : data || [];
        updateCount();
        if (error) {
            console.error('Could not load principal accounts:', error.message);
            const missing = error.code === 'PGRST202' || /does not exist|schema cache/i.test(error.message || '');
            showMessage(missing
                ? 'Principal approval is not set up yet. Run supabase/principal_approval.sql in Supabase.'
                : `Could not load principal accounts: ${error.message}`);
            return;
        }
        render();
    }

    function updateCount() {
        const waiting = accounts.filter((a) => a.account_status === 'pending').length;
        $('principalPendingBadge').hidden = waiting === 0;
        $('principalPendingBadge').textContent = `${waiting} waiting`;
        $('principalPendingNavBadge').hidden = waiting === 0;
        $('principalPendingNavBadge').textContent = String(waiting);
    }

    function render() {
        const filter = $('principalStatusFilter').value;
        const query = $('principalAccountSearch').value.trim().toLowerCase();
        const shown = accounts.filter((a) => {
            const group = a.account_status === 'revoked' ? 'declined' : a.account_status;
            return (filter === 'all' || group === filter)
                && (!query || [nameOf(a), a.email, a.school, a.school_id, a.deped_employee_id].join(' ').toLowerCase().includes(query));
        });
        if (!shown.length) {
            showMessage(!accounts.length ? 'No principal accounts yet.'
                : filter === 'pending' && !query ? 'No accounts are waiting for approval.'
                : 'No principal accounts match.');
            return;
        }
        $('principalAccountsBody').replaceChildren(...shown.map(accountRow));
    }

    function accountRow(account) {
        const row = el('tr');
        const status = STATUS[account.account_status] || STATUS.pending;

        const person = el('td');
        person.append(el('strong', '', nameOf(account)), el('span', 'principal-sub', account.email || 'No email'));
        if (account.email_confirmed === false) person.append(el('span', 'principal-sub is-warning', 'Email not confirmed'));
        person.append(el('span', 'principal-sub', `Employee ID: ${account.deped_employee_id || 'not given'}`));

        const school = el('td');
        school.append(el('strong', '', account.school || 'No school set'));
        if (account.school) {
            school.append(el('span', `principal-sub${account.school_id ? '' : ' is-warning'}`,
                account.school_id ? `School ID ${account.school_id}` : 'Not in the school list'));
        }
        if (account.current_principal_names) {
            school.append(el('span', 'principal-conflict',
                `${account.account_status === 'active' ? 'Also has another approved principal' : 'Already has an approved principal'}: ${account.current_principal_names}`));
        }

        const state = el('td');
        state.append(el('span', `principal-status ${status.className}`, status.label));
        if (account.decided_at) state.append(el('span', 'principal-sub', dateOf(account.decided_at)));
        if (account.note) state.append(el('span', 'principal-sub', account.note));

        const actions = el('td', 'principal-actions');
        const add = (action, label, className) => {
            const button = el('button', className, label);
            button.type = 'button';
            button.setAttribute('aria-label', `${label}: ${nameOf(account)}`);
            button.addEventListener('click', () => openDecision(account, action));
            actions.append(button);
        };
        if (account.account_status === 'active') {
            add('revoke', 'Remove access', 'school-node-delete');
        } else {
            add('approve', account.current_principal_names ? 'Replace principal' : 'Approve', 'school-node-view');
            if (account.account_status === 'pending') add('decline', 'Decline', 'school-node-delete');
        }

        row.append(person, school, el('td', '', dateOf(account.signed_up_at)), state, actions);
        return row;
    }

    function openDecision(account, action) {
        decision = { account, action };
        const name = nameOf(account);
        const school = account.school || 'their school';
        const approving = action === 'approve';
        const replacing = Boolean(approving && account.current_principal_names);
        const teachers = Number(account.teacher_count) || 0;

        $('principalDecisionTitle').textContent = replacing ? `Replace the principal of ${school}?`
            : approving ? `Approve ${name}?`
            : action === 'decline' ? `Decline ${name}?` : `Remove access for ${name}?`;
        $('principalDecisionText').textContent = approving
            ? `${name} will be able to see the workload of every teacher at ${school}, and the school's burnout results without names. `
                + (teachers === 1 ? 'The 1 teacher there will be notified.'
                    : teachers ? `All ${teachers} teachers there will be notified.`
                    : 'No teachers are registered there yet.')
            : action === 'decline' ? `${name} will not get access to ${school}. They will see your reason when they log in.`
            : `${name} will immediately lose access to the records of ${school}. They will see your reason when they log in.`;

        const warning = $('principalDecisionWarning');
        warning.hidden = !replacing;
        warning.textContent = replacing
            ? `${school} already has an approved principal: ${account.current_principal_names}. Continuing removes their access. If you were not told about a change of principal, this sign-up may not be genuine.`
            : '';

        $('principalCheckedRow').hidden = !approving;
        $('principalChecked').checked = false;
        $('principalReason').value = '';
        $('principalReasonLabel').textContent = approving ? 'Note to the principal (optional)' : 'Reason (the person will see this)';
        $('principalDecisionError').textContent = '';
        $('principalDecisionSubmit').textContent = replacing ? 'Replace principal'
            : approving ? 'Approve' : action === 'decline' ? 'Decline' : 'Remove access';

        $('principalDecisionModal').classList.add('is-open');
        $('principalDecisionModal').setAttribute('aria-hidden', 'false');
        (approving ? $('principalChecked') : $('principalReason')).focus();
    }

    function closeDecision() {
        decision = null;
        $('principalDecisionModal').classList.remove('is-open');
        $('principalDecisionModal').setAttribute('aria-hidden', 'true');
    }

    async function submitDecision(event) {
        event.preventDefault();
        if (!decision) return;
        const { account, action } = decision;
        const approving = action === 'approve';
        const reason = $('principalReason').value.trim();
        const errorText = $('principalDecisionError');
        if (approving && !$('principalChecked').checked) {
            errorText.textContent = 'Check this person against the official list first, then tick the box.';
            return;
        }
        if (!approving && !reason) {
            errorText.textContent = 'Give a reason.';
            return;
        }

        const submit = $('principalDecisionSubmit');
        submit.disabled = true;
        errorText.textContent = '';
        const { error } = await window.supabaseClient.rpc('admin_decide_principal', {
            p_principal_id: account.id,
            p_action: action,
            p_note: reason || null,
            p_replace: approving ? account.current_principal_ids || [] : []
        });
        submit.disabled = false;
        if (error) {
            errorText.textContent = error.message;
            return;
        }

        window.logActivity?.(`principal.${action}`, `${nameOf(account)}, ${account.school || 'no school'}`);
        closeDecision();
        await load();
        // The school summary names the approved principal.
        if (!viewingAllSchools) loadSchoolData(currentSelectedSchool);
    }

    document.addEventListener('DOMContentLoaded', () => {
        $('principalStatusFilter').addEventListener('change', render);
        $('principalAccountSearch').addEventListener('input', render);
        $('principalDecisionForm').addEventListener('submit', submitDecision);
        $('principalDecisionCancel').addEventListener('click', closeDecision);
        $('principalDecisionClose').addEventListener('click', closeDecision);
        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && decision) closeDecision();
        });
        load();
    });
})();
