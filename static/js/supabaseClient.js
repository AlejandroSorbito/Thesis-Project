if (typeof window.supabaseClient === 'undefined') {
    const supabaseUrl = "https://ilhfhkrshggvixezfhvo.supabase.co";
    const supabaseKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlsaGZoa3JzaGdndml4ZXpmaHZvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQzNjg2MzQsImV4cCI6MjA5OTk0NDYzNH0.GpDxH9EpUNlvpKjRhuy4XRmhmJlMIBfVnQzI1qZPunM";

    window.supabaseClient = supabase.createClient(supabaseUrl, supabaseKey);
}

// The signed-in user's role and account status. Returns { profile, error }.
// account_status comes from supabase/principal_approval.sql; until that file
// is run, only the role is read and every account counts as approved.
window.loadAccount = async function (userId) {
    const read = (columns) => window.supabaseClient.from('profiles').select(columns).eq('id', userId).single();
    let { data, error } = await read('role, account_status');
    if (error?.code === '42703') ({ data, error } = await read('role'));
    return { profile: data, error };
};

// Principals get no access until an admin approves them, and teachers until
// their principal or an admin does (supabase/teacher_approval.sql).
window.isUnapprovedAccount = function (profile) {
    return ['principal', 'teacher'].includes((profile?.role || '').trim().toLowerCase())
        && (profile.account_status || 'active') !== 'active';
};
