// The school registry (supabase/schools.sql), shared by the admin dashboard
// and the registration page.

// Resolves to { schools } sorted by name, or { error } with a readable message.
window.fetchSchools = async function () {
    try {
        const { data, error } = await window.supabaseClient
            .from('schools')
            .select('school_id, school_name, short_code, district, division')
            .order('school_name', { ascending: true });
        if (error) throw error;
        return { schools: data || [] };
    } catch (err) {
        console.error('Could not load the school list:', err);
        return { error: err.message || 'Could not load the school list.' };
    }
};
