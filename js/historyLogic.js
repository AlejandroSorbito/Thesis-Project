// Activity history page.

document.addEventListener('DOMContentLoaded', () => {
    initRoleRouting();
    initHistoryFilters();
    document.getElementById('navRefreshBtn')?.addEventListener('click', () => window.location.reload());
});

// Role-aware navigation
function initRoleRouting() {
    const params = new URLSearchParams(window.location.search);
    let origin = params.get('origin');

    // Check URL param first, then sessionStorage, then referrer
    if (!origin) {
        origin = sessionStorage.getItem('kandili_user_role');
    }
    if (!origin) {
        const ref = (document.referrer || '').toLowerCase();
        if (ref.includes('admin')) {
            origin = 'admin';
        } else if (ref.includes('principal')) {
            origin = 'principal';
        } else {
            origin = 'teacher';
        }
    }

    // Lock in the active role
    sessionStorage.setItem('kandili_user_role', origin);

    // Adjust Dashboard Destination Link
    const dashboardLink = document.getElementById('navDashboardLink');
    if (dashboardLink) {
        if (origin === 'admin') {
            dashboardLink.setAttribute('href', '../admin/admindashboard.html');
            dashboardLink.querySelector('span') && (dashboardLink.querySelector('span').textContent = 'Admin Console');
        } else if (origin === 'principal') {
            dashboardLink.setAttribute('href', '../principal/principaldashboard.html');
            dashboardLink.querySelector('span') && (dashboardLink.querySelector('span').textContent = 'Dashboard');
        } else {
            dashboardLink.setAttribute('href', '../teacher/teacherdashboard.html');
            dashboardLink.querySelector('span') && (dashboardLink.querySelector('span').textContent = 'Dashboard');
        }
    }

    // Preserve ?origin= on ALL sidebar links so clicking them doesn't drop role
    const linksToPreserve = [
        { id: 'navNotificationsLink', file: 'notification.html' },
        { id: 'navMessagesLink', file: 'message.html' },
        { id: 'navCalendarLink', file: 'calendar.html' },
        { id: 'navHistoryLink', file: 'history.html' },
        { id: 'navSettingsLink', file: 'settings.html' }
    ];

    linksToPreserve.forEach(item => {
        const elem = document.getElementById(item.id);
        if (elem) {
            elem.setAttribute('href', `${item.file}?origin=${origin}`);
        }
    });

    // Safe Back Button Handler
    const backBtn = document.getElementById('navBackBtn');
    if (backBtn) {
        backBtn.removeAttribute('onclick');
        backBtn.addEventListener('click', (e) => {
            e.preventDefault();

            let targetDashboard = '../teacher/teacherdashboard.html';
            const currentRole = (sessionStorage.getItem('kandili_user_role') || origin || '').toLowerCase();
            if (currentRole === 'admin') targetDashboard = '../admin/admindashboard.html';
            else if (currentRole === 'principal') targetDashboard = '../principal/principaldashboard.html';
            window.location.href = targetDashboard;
        });
    }
}

// Activity list: the signed-in user's own entries from activity_log.
const CATEGORY_STYLE = {
    submission: { icon: 'icon-submit', badge: 'badge-submit', label: 'Submission' },
    update: { icon: 'icon-update', badge: 'badge-update', label: 'Update' },
    admin: { icon: 'icon-approve', badge: 'badge-approve', label: 'Admin' }
};
const HISTORY_LIMIT = 300;

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function describeActivity(row) {
    const type = window.ACTIVITY_TYPES?.[row.action] || { title: row.action, category: 'update', icon: 'fa-circle-info' };
    const when = new Date(row.created_at);
    return {
        ...type,
        detail: row.detail || '',
        timestamp: when.getTime(),
        dateText: when.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }),
        timeText: when.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    };
}

function renderActivity(entry) {
    const style = CATEGORY_STYLE[entry.category] || CATEGORY_STYLE.update;
    const item = document.createElement('div');
    item.className = 'history-item';
    item.dataset.category = entry.category;
    item.dataset.important = entry.important ? 'true' : 'false';
    item.dataset.timestamp = String(entry.timestamp);
    item.innerHTML = `
        <div class="history-icon-circle ${style.icon}">
            <i class="fas ${escapeHtml(entry.icon)}"></i>
        </div>
        <div class="history-item-main">
            <strong>${escapeHtml(entry.title)}</strong>
            ${entry.detail ? `<div class="history-item-meta">${escapeHtml(entry.detail)}</div>` : ''}
        </div>
        <span class="history-badge ${style.badge}">${style.label}</span>
        <div class="history-date">${escapeHtml(entry.dateText)}<br><small>${escapeHtml(entry.timeText)}</small></div>`;
    return item;
}

async function loadActivity() {
    const { data: { session } } = await window.supabaseClient.auth.getSession();
    if (!session?.user) return { error: 'No active session found.' };
    const { data, error } = await window.supabaseClient
        .from('activity_log')
        .select('action, detail, created_at')
        .eq('user_id', session.user.id)
        .order('created_at', { ascending: false })
        .limit(HISTORY_LIMIT);
    if (error) {
        console.error('Could not load activity history:', error);
        return { error: 'Could not load your activity history. Try again later.' };
    }
    return { rows: data || [] };
}

async function initHistoryFilters() {
    const searchInput = document.getElementById('searchInput');
    const filterSelect = document.getElementById('filterType');
    const searchBtn = document.getElementById('searchBtn');
    const resetBtn = document.getElementById('resetBtn');
    const historyList = document.getElementById('historyList');
    const loadMessage = document.getElementById('historyLoadMessage');
    const emptyState = document.getElementById('historyEmpty');
    const emptyTitle = document.getElementById('historyEmptyTitle');
    const modeButtons = Array.from(document.querySelectorAll('[data-history-mode]'));

    if (!historyList) return;

    const role = (sessionStorage.getItem('kandili_user_role') || '').toLowerCase();
    const adminOption = filterSelect?.querySelector('option[value="admin"]');
    if (adminOption) adminOption.hidden = role !== 'admin';

    const { rows, error } = await loadActivity();
    if (error) {
        loadMessage.textContent = error;
        loadMessage.classList.add('is-error');
        return;
    }
    loadMessage.hidden = true;

    // Rows arrive newest first. Each keeps its full text for the search box.
    const items = rows.map((row) => {
        const entry = describeActivity(row);
        const item = renderActivity(entry);
        item.dataset.search = [entry.title, entry.detail, entry.dateText, entry.timeText, CATEGORY_STYLE[entry.category]?.label]
            .join(' ').toLowerCase();
        historyList.appendChild(item);
        return item;
    });
    let activeMode = 'recent';

    function applyFilters() {
        const query = (searchInput?.value || '').trim().toLowerCase();
        const selectedCategory = (filterSelect?.value || 'all').toLowerCase();
        let visibleCount = 0;

        items.forEach((item) => {
            const matchesQuery = !query || item.dataset.search.includes(query);
            const matchesCategory = selectedCategory === 'all' || item.dataset.category === selectedCategory;
            const matchesMode = activeMode === 'recent' || item.dataset.important === 'true';
            const visible = matchesQuery && matchesCategory && matchesMode;
            item.style.display = visible ? 'flex' : 'none';
            if (visible) visibleCount++;
        });

        if (emptyState) {
            emptyState.style.display = visibleCount === 0 ? 'block' : 'none';
            const emptyMessage = emptyState.querySelector('p');
            if (!items.length) {
                if (emptyTitle) emptyTitle.textContent = 'No activity yet';
                if (emptyMessage) emptyMessage.textContent = 'Uploads, assessments and account changes you make will be listed here.';
            } else {
                if (emptyTitle) emptyTitle.textContent = 'No matching activity found';
                if (emptyMessage) {
                    emptyMessage.textContent = activeMode === 'relevant'
                        ? 'No key actions match your current filters.'
                        : 'Try adjusting your search keywords or switching category filters.';
                }
            }
        }
    }

    function setMode(mode) {
        activeMode = mode;
        modeButtons.forEach((button) => {
            const isActive = button.dataset.historyMode === mode;
            button.classList.toggle('is-active', isActive);
            button.setAttribute('aria-pressed', String(isActive));
        });
    }

    searchBtn?.addEventListener('click', applyFilters);
    searchInput?.addEventListener('keyup', (e) => {
        if (e.key === 'Enter') applyFilters();
    });
    filterSelect?.addEventListener('change', applyFilters);
    modeButtons.forEach((button) => {
        button.addEventListener('click', () => {
            setMode(button.dataset.historyMode === 'relevant' ? 'relevant' : 'recent');
            applyFilters();
        });
    });
    resetBtn?.addEventListener('click', () => {
        if (searchInput) searchInput.value = '';
        if (filterSelect) filterSelect.value = 'all';
        setMode('recent');
        applyFilters();
    });

    applyFilters();
}
