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
    'teacher.approve': { title: 'Teacher account approved', category: 'update', icon: 'fa-user-check', important: true },
    'teacher.decline': { title: 'Teacher account declined', category: 'update', icon: 'fa-user-xmark', important: true },
    'teacher.revoke': { title: 'Teacher access removed', category: 'admin', icon: 'fa-user-lock', important: true },
    'principal.approve': { title: 'Principal account approved', category: 'admin', icon: 'fa-user-check', important: true },
    'principal.decline': { title: 'Principal account declined', category: 'admin', icon: 'fa-user-xmark', important: true },
    'principal.revoke': { title: 'Principal access removed', category: 'admin', icon: 'fa-user-lock', important: true },
    'terms.save': { title: 'Trimester dates saved', category: 'admin', icon: 'fa-calendar-days', important: true },
    'assessment.open': { title: 'Assessment opened', category: 'admin', icon: 'fa-toggle-on', important: true },
    'assessment.close': { title: 'Assessment closed', category: 'admin', icon: 'fa-toggle-off', important: true },
    'section.add': { title: 'Class section added', category: 'update', icon: 'fa-layer-group' },
    'section.edit': { title: 'Class section edited', category: 'update', icon: 'fa-layer-group' },
    'section.remove': { title: 'Class section removed', category: 'update', icon: 'fa-layer-group' },
    'grades.save': { title: 'Learner grades saved', category: 'submission', icon: 'fa-graduation-cap', important: true },
    'grades.delete': { title: 'Learner grades deleted', category: 'update', icon: 'fa-graduation-cap', important: true },
    'request.approve': { title: 'Teacher request approved', category: 'update', icon: 'fa-circle-check', important: true },
    'request.decline': { title: 'Teacher request declined', category: 'update', icon: 'fa-circle-xmark', important: true },
    'reallocation.apply': { title: 'Duty moved to another teacher', category: 'update', icon: 'fa-right-left', important: true },
    'school.edit': { title: 'School details edited', category: 'admin', icon: 'fa-school', important: true },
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
