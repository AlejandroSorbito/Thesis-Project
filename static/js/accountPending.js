// Waiting page for principals whose account is not approved
// (supabase/principal_approval.sql).
const PENDING_TEXT = {
    pending: {
        title: 'Waiting for approval',
        text: 'An administrator needs to confirm that you are the principal of this school before you can see its records. Log in again later to check.'
    },
    declined: {
        title: 'Account not approved',
        text: 'An administrator did not approve this account as principal of the school below. If this is a mistake, contact your division office.'
    },
    revoked: {
        title: 'Access ended',
        text: 'This account no longer has access to the school\'s records. If this is a mistake, contact your division office.'
    }
};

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
    if (!window.isUnapprovedPrincipal(profile)) {
        const role = (profile.role || '').trim().toLowerCase();
        window.location.href = role === 'principal' ? '../principal/principaldashboard.html'
            : role === 'admin' ? '../admin/admindashboard.html'
            : '../teacher/teacherdashboard.html';
        return;
    }

    const message = PENDING_TEXT[profile.account_status] || PENDING_TEXT.pending;
    title.textContent = message.title;
    text.textContent = message.text;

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
