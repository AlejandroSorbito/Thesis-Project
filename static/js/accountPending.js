// Waiting page for people whose account is not approved
// (supabase/principal_approval.sql and teacher_approval.sql).
const PENDING_TEXT = {
    principal: {
        pending: 'An administrator needs to confirm that you are the principal of this school before you can see its records. Log in again later to check.',
        declined: 'An administrator did not approve this account as principal of the school below. If this is a mistake, contact your division office.',
        revoked: 'This account no longer has access to the school\'s records. If this is a mistake, contact your division office.'
    },
    teacher: {
        pending: 'The principal of your school needs to confirm that you teach there. Let them know you signed up, then log in again later to check.',
        declined: 'This account was not approved as a teacher at the school below. If this is a mistake, talk to your principal.',
        revoked: 'This account no longer has access to Kandili. If this is a mistake, talk to your principal.'
    }
};
const PENDING_TITLE = { pending: 'Waiting for approval', declined: 'Account not approved', revoked: 'Access ended' };

async function showAccountStatus() {
    const { data: { session } } = await window.supabaseClient.auth.getSession();
    if (!session) {
        window.location.href = 'login.html';
        return;
    }
    const title = document.getElementById('pendingTitle');
    const text = document.getElementById('pendingText');
    const { profile, error } = await window.loadAccount(session.user.id);
    if (error || !profile) {
        title.textContent = 'Could not check your account';
        text.textContent = 'Check your connection and try again.';
        return;
    }
    const role = (profile.role || '').trim().toLowerCase();
    if (!window.isUnapprovedAccount(profile)) {
        window.location.href = role === 'principal' ? '../principal/principaldashboard.html'
            : role === 'admin' ? '../admin/admindashboard.html'
            : '../teacher/teacherdashboard.html';
        return;
    }

    const status = PENDING_TITLE[profile.account_status] ? profile.account_status : 'pending';
    title.textContent = PENDING_TITLE[status];
    text.textContent = PENDING_TEXT[role][status];
    if (role === 'teacher' && status === 'pending') {
        const { data: principal, error: principalError } = await window.supabaseClient.rpc('my_school_principal_name');
        if (!principalError && !principal) {
            text.textContent = 'Your school has no principal on Kandili yet, so an administrator needs to confirm that you teach there. Log in again later to check.';
        }
    }

    const { data: details } = await window.supabaseClient
        .from('profiles')
        .select('first_name, last_name, school, assigned_institution, account_status_note')
        .eq('id', session.user.id)
        .single();
    const setRow = (id, value) => {
        document.getElementById(id).textContent = value || '';
        document.getElementById(`${id}Row`).hidden = !value;
    };
    setRow('pendingName', [details?.first_name, details?.last_name].filter(Boolean).join(' '));
    setRow('pendingSchool', details?.school || details?.assigned_institution);
    setRow('pendingNote', details?.account_status_note);
}

document.addEventListener('DOMContentLoaded', () => {
    const button = document.getElementById('checkAgainBtn');
    button.addEventListener('click', async () => {
        button.disabled = true;
        await showAccountStatus();
        button.disabled = false;
    });
    showAccountStatus();
});
