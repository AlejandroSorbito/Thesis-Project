// Activity history: records the signed-in user's own actions in activity_log
// (supabase/activity_log.sql) and describes them for kandili/general/history.html.

// category matches the history page filter; important entries show under "Relevant".
window.ACTIVITY_TYPES = {
    'class_program.upload': { title: 'Class program uploaded', category: 'submission', icon: 'fa-file-arrow-up', important: true },
    'class_program.subjects': { title: 'Subjects taught updated', category: 'update', icon: 'fa-list-check', important: true },
    'class_program.restore': { title: 'Earlier class program restored', category: 'update', icon: 'fa-rotate-left', important: true },
    'assessment.submit': { title: 'Well-being assessment submitted', category: 'submission', icon: 'fa-clipboard-check', important: true },
    'profile.update': { title: 'Profile details updated', category: 'update', icon: 'fa-pen-to-square' },
    'profile.photo': { title: 'Profile photo changed', category: 'update', icon: 'fa-camera' },
    'password.change': { title: 'Password changed', category: 'update', icon: 'fa-key', important: true },
    'account.create': { title: 'User account created', category: 'admin', icon: 'fa-user-plus', important: true },
    'account.edit': { title: 'Teacher profile edited', category: 'admin', icon: 'fa-user-pen' },
    'principal.approve': { title: 'Principal account approved', category: 'admin', icon: 'fa-user-check', important: true },
    'principal.decline': { title: 'Principal account declined', category: 'admin', icon: 'fa-user-xmark', important: true },
    'principal.revoke': { title: 'Principal access removed', category: 'admin', icon: 'fa-user-lock', important: true },
    'terms.save': { title: 'Trimester dates saved', category: 'admin', icon: 'fa-calendar-days', important: true },
    'school.create': { title: 'School registered', category: 'admin', icon: 'fa-school', important: true },
    'school.remove': { title: 'School removed', category: 'admin', icon: 'fa-school-circle-xmark', important: true }
};

// Never throws: a failed log entry must not undo or block the action itself.
window.logActivity = async function (action, detail = '') {
    try {
        const { data: { session } } = await window.supabaseClient.auth.getSession();
        if (!session?.user) return;
        const { error } = await window.supabaseClient
            .from('activity_log')
            .insert({ user_id: session.user.id, action, detail: detail || null });
        if (error) console.warn('Activity not recorded:', error.message);
    } catch (err) {
        console.warn('Activity not recorded:', err);
    }
};
