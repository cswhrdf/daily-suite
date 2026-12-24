import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'

import { authGuard } from './guard'

const routes: RouteRecordRaw[] = [
  {
    path: '/',
    component: () => import('../layouts/DefaultLayout.vue'),
    meta: { requiresAuth: true },
    children: [
      {
        path: '',
        name: 'home',
        component: () => import('../views/HomeView.vue'),
        meta: {
          requiresAuth: true,
          title: 'nav.home',
          showInNav: true,
          icon: 'mdi-home-outline',
        },
      },
      {
        path: 'todos',
        name: 'todos',
        component: () => import('../views/TodosView.vue'),
        meta: {
          requiresAuth: true,
          title: 'nav.todos',
          showInNav: true,
          icon: 'mdi-format-list-checks',
        },
      },
      {
        path: 'notes',
        name: 'notes',
        component: () => import('../views/NotesView.vue'),
        meta: {
          requiresAuth: true,
          title: 'nav.notes',
          showInNav: true,
          icon: 'mdi-notebook-outline',
          wideContent: true,
        },
      },
      {
        path: 'notes/shared',
        name: 'notes-shared',
        component: () => import('../views/SharedNotesView.vue'),
        meta: {
          requiresAuth: true,
          title: 'nav.sharedNotes',
          wideContent: true,
        },
        children: [
          {
            path: ':id',
            name: 'notes-shared-detail',
            component: () => import('../views/SharedNoteDetailView.vue'),
            meta: {
              requiresAuth: true,
              title: 'nav.sharedNotes',
              wideContent: true,
            },
          },
        ],
      },
      {
        path: 'notes/styles',
        name: 'notes-styles',
        component: () => import('../views/NoteStylesView.vue'),
        meta: {
          requiresAuth: true,
          title: 'nav.noteStyles',
          wideContent: true,
        },
      },
      {
        path: 'notes/graph',
        name: 'notes-graph',
        component: () => import('../views/NotesGraphView.vue'),
        meta: { requiresAuth: true, title: 'nav.notesGraph' },
      },
      {
        path: 'calendar',
        name: 'calendar',
        component: () => import('../views/CalendarView.vue'),
        meta: {
          requiresAuth: true,
          title: 'nav.calendar',
          showInNav: true,
          icon: 'mdi-calendar-outline',
        },
      },
      {
        path: 'settings/plugins',
        name: 'plugin-settings',
        component: () => import('../views/PluginSettingsView.vue'),
        meta: { requiresAuth: true, title: 'nav.pluginSettings' },
      },
    ],
  },
  {
    path: '/login',
    name: 'login',
    component: () => import('../views/LoginView.vue'),
    meta: { requiresAuth: false },
  },
]

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
})

router.beforeEach(authGuard)

export default router
