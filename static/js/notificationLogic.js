document.addEventListener('DOMContentLoaded', async () => {
    updateSidebarDashboardLink();
    const refreshBtn = document.getElementById('navRefreshBtn');
    refreshBtn?.addEventListener('click', async () => {
        refreshBtn.disabled = true;
        await loadNotifications();
        refreshBtn.disabled = false;
    });
    document.getElementById('markAllReadBtn')?.addEventListener('click', markAllRead);
    await loadNotifications();
});

function updateSidebarDashboardLink() {
    const dashboardLink = document.getElementById('sidebarDashboardLink') || document.getElementById('navDashboardLink');
    if (!dashboardLink) return;

    let role = (sessionStorage.getItem('kandili_user_role') || '').trim().toLowerCase();
    if (!role) {
        const urlParams = new URLSearchParams(window.location.search);
        role = (urlParams.get('origin') || '').trim().toLowerCase();
    }

    if (role === 'principal') {
        dashboardLink.href = '../principal/principaldashboard.html';
    } else if (role === 'admin') {
        dashboardLink.href = '../admin/admindashboard.html';
    } else if (role === 'teacher') {
        dashboardLink.href = '../teacher/teacherdashboard.html';
    }
}

let newestShown = null; // created_at of the newest notification on the page

// The unread count beside the title and in the menu, and the button, show only
// when something is unread.
function showUnreadCount(count) {
    ['unreadCountBadge', 'sidebarNotificationBadge'].forEach((id) => {
        const badge = document.getElementById(id);
        if (!badge) return;
        badge.textContent = count;
        badge.hidden = !count;
    });
    const button = document.getElementById('markAllReadBtn');
    if (button) button.hidden = !count;
}

// mark_my_notifications_read is in supabase/notifications_read.sql.
async function markAllRead() {
    const button = document.getElementById('markAllReadBtn');
    button.disabled = true;
    const { error } = await window.supabaseClient.rpc('mark_my_notifications_read', { p_until: newestShown });
    button.disabled = false;
    if (error) {
        console.error('Could not mark notifications as read:', error);
        await window.showMessage(/schema cache|does not exist/i.test(error.message || '')
            ? 'Marking notifications as read is not set up yet. Run supabase/notifications_read.sql in the Supabase SQL editor.'
            : `The notifications could not be marked as read: ${error.message}`);
        return;
    }
    await loadNotifications();
}

async function loadNotifications() {
    try {
        const { data: { session } } = await window.supabaseClient.auth.getSession();
        if (!session) return;

        // Fetch notifications for current user
        const { data: notifications, error } = await window.supabaseClient
            .from('notifications')
            .select('*')
            .eq('user_id', session.user.id)
            .order('created_at', { ascending: false });

        // Find notification container (handles common class/ID patterns)
        const container = document.querySelector('.notification-list') || 
                          document.querySelector('.notifications-container') ||
                          document.querySelector('.card-body');

        if (!container) return;

        container.innerHTML = '';
        // is_read is missing until supabase/notifications_read.sql has been run;
        // nothing is marked as new until then.
        const isUnread = (notif) => notif.is_read === false;
        newestShown = notifications?.[0]?.created_at || null;
        showUnreadCount((notifications || []).filter(isUnread).length);

        if (error) {
            console.error("Error loading notifications:", error.message);
            container.innerHTML = `<div style="padding: 1.5rem; text-align: center; color: #ef4444;">Failed to load notifications.</div>`;
            return;
        }

        if (!notifications || notifications.length === 0) {
            container.innerHTML = `<div style="padding: 1.5rem; text-align: center; color: #64748b;">No recent notifications.</div>`;
            return;
        }

        notifications.forEach(notif => {
            const formattedDate = new Date(notif.created_at).toLocaleDateString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
            
            const card = document.createElement('div');
            card.style.cssText = 'padding: 1rem; margin-bottom: 0.75rem; background: #ffffff; border-left: 4px solid #0038A8; border-radius: 6px; box-shadow: 0 2px 4px rgba(0,0,0,0.05);';
            if (notif.type === 'warning' || notif.type === 'alert') {
                card.style.borderLeftColor = '#C8102E';
            }

            // Titles and messages can contain text typed by people (e.g. a
            // principal's note), so they are set as text, never as HTML.
            card.innerHTML = `
                <div style="display: flex; justify-content: space-between; margin-bottom: 0.25rem;">
                    <strong style="color: #0f172a; font-size: 1rem;"></strong>
                    <span style="color: #94a3b8; font-size: 0.8rem;"></span>
                </div>
                <p style="color: #475569; margin: 0; font-size: 0.9rem;"></p>
            `;
            card.querySelector('strong').textContent = notif.title || '';
            if (isUnread(notif)) {
                card.classList.add('notification-item--unread');
                const tag = document.createElement('span');
                tag.className = 'notification-new-tag';
                tag.textContent = 'New';
                card.querySelector('strong').append(tag);
            }
            card.querySelector('div > span').textContent = formattedDate;
            card.querySelector('p').textContent = notif.message || '';
            container.appendChild(card);
        });
    } catch (err) {
        console.error("Failed to fetch notifications:", err);
    }
}