import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import RequireAuth from "@/components/layout/require-auth";

// Every screen is its own chunk. All fifteen windows run this file, each in
// its own webview: an overlay should only load its own screen, not the main
// window's forty. The chunks are on disk; React still waits about
// 300 ms before it replaces a fallback, once per window at launch.
const AppLayout = lazy(() => import("@/components/layout/app-layout"));
const BlueprintsPage = lazy(() => import("@/pages/blueprints-page"));
const TelemetryPage = lazy(() => import("@/pages/telemetry-page"));
const BlueprintDetailPage = lazy(() => import("@/pages/blueprint-detail-page"));
const ItemsPage = lazy(() => import("@/pages/items-page"));
const ItemDetailPage = lazy(() => import("@/pages/item-detail-page"));
const PlacesPage = lazy(() => import("@/pages/places-page"));
const PlaceDetailPage = lazy(() => import("@/pages/place-detail-page"));
const MarkersPage = lazy(() => import("@/pages/markers-page"));
const FactionsPage = lazy(() => import("@/pages/factions-page"));
const LorePage = lazy(() => import("@/pages/lore-page"));
const LoreArticlePage = lazy(() => import("@/pages/lore-article-page"));
const LoreSystemPage = lazy(() => import("@/pages/lore-system-page"));
const MissionsPage = lazy(() => import("@/pages/missions-page"));
const MissionDetailPage = lazy(() => import("@/pages/mission-detail-page"));
const ReputationsPage = lazy(() => import("@/pages/reputations-page"));
const InventoryPage = lazy(() => import("@/pages/inventory-page"));
const InventoryQuickAddPage = lazy(() => import("@/pages/inventory-quick-add-page"));
const InventoryParcelsPage = lazy(() => import("@/pages/inventory-parcels-page"));
const OrgsPage = lazy(() => import("@/pages/orgs-page"));
const OrgInventoryPage = lazy(() => import("@/pages/org-inventory-page"));
const OrgDetailPage = lazy(() => import("@/pages/org-detail-page"));
const OrgEventPage = lazy(() => import("@/pages/org-event-page"));
const FriendsPage = lazy(() => import("@/pages/friends-page"));
const OrdersPage = lazy(() => import("@/pages/orders-page"));
const OrderDetailPage = lazy(() => import("@/pages/order-detail-page"));
const RequestDetailPage = lazy(() => import("@/pages/request-detail-page"));
const RequestsPage = lazy(() => import("@/pages/requests-page"));
const JobBoardPage = lazy(() => import("@/pages/job-board-page"));
const JobBoardDetailPage = lazy(() => import("@/pages/job-board-detail-page"));
const RefiningPage = lazy(() => import("@/pages/refining-page"));
const SettingsPage = lazy(() => import("@/pages/settings-page"));
const HomePage = lazy(() => import("@/pages/home-page"));
const LoginPage = lazy(() => import("@/pages/login-page"));
const OverlayPage = lazy(() => import("@/pages/overlay-page"));
const CapturePage = lazy(() => import("@/pages/capture-page"));
const NotesPage = lazy(() => import("@/pages/notes-page"));
const NotesOverlayPage = lazy(() => import("@/pages/notes-overlay-page"));
const NotificationsOverlayPage = lazy(() => import("@/pages/notifications-overlay-page"));
const CargoPage = lazy(() => import("@/pages/cargo-page"));
const CargoOverlayPage = lazy(() => import("@/pages/cargo-overlay-page"));
const SquadOverlayPage = lazy(() => import("@/pages/squad-overlay-page"));
const PlanOverlayPage = lazy(() => import("@/pages/plan-overlay-page"));
const MapOverlayPage = lazy(() => import("@/pages/map-overlay-page"));
const NpsOverlayPage = lazy(() => import("@/pages/nps-overlay-page"));
const RadarOverlayPage = lazy(() => import("@/pages/radar-overlay-page"));
const HaloOverlayPage = lazy(() => import("@/pages/halo-overlay-page"));
const JobsOverlayPage = lazy(() => import("@/pages/jobs-overlay-page"));
const RadialOverlayPage = lazy(() => import("@/pages/radial-overlay-page"));
const ChatPage = lazy(() => import("@/pages/chat-page"));
const ChatOverlayPage = lazy(() => import("@/pages/chat-overlay-page"));

export default function App() {
  return (
    // Empty rather than a spinner: most windows load hidden, over the game.
    <Suspense fallback={null}>
      <Routes>
        {/* Standalone windows: frameless and transparent, so they sit outside
            the chrome that AppLayout provides. */}
        <Route path="overlay" element={<OverlayPage />} />
        <Route path="capture" element={<CapturePage />} />
        <Route path="notes-overlay" element={<NotesOverlayPage />} />
        <Route
          path="notifications"
          element={<NotificationsOverlayPage placement="corner" />}
        />
        <Route
          path="banners"
          element={<NotificationsOverlayPage placement="top" />}
        />
        <Route path="cargo-overlay" element={<CargoOverlayPage />} />
        <Route path="squad-overlay" element={<SquadOverlayPage />} />
        <Route path="plan-overlay" element={<PlanOverlayPage />} />
        <Route path="map-overlay" element={<MapOverlayPage />} />
        <Route path="nps-overlay" element={<NpsOverlayPage />} />
        <Route path="radar-overlay" element={<RadarOverlayPage />} />
        <Route path="halo-overlay" element={<HaloOverlayPage />} />
        <Route path="jobs-overlay" element={<JobsOverlayPage />} />
        <Route path="radial" element={<RadialOverlayPage />} />
        <Route path="chat-overlay" element={<ChatOverlayPage />} />

        <Route element={<AppLayout />}>
          <Route index element={<Navigate to="/home" replace />} />

          <Route path="home" element={<HomePage />} />

          <Route path="blueprints" element={<BlueprintsPage />} />
          <Route path="blueprints/:slug" element={<BlueprintDetailPage />} />

          <Route path="items" element={<ItemsPage />} />
          <Route path="items/:slug" element={<ItemDetailPage />} />

          <Route path="places" element={<PlacesPage />} />
          <Route path="places/:slug" element={<PlaceDetailPage />} />

          <Route path="missions" element={<MissionsPage />} />
          <Route path="missions/:missionId" element={<MissionDetailPage />} />

          {/* With an id when the search palette points at one faction. */}
          <Route path="factions" element={<FactionsPage />} />
          <Route path="factions/:factionId" element={<FactionsPage />} />

          <Route path="lore" element={<LorePage />} />
          <Route path="lore/systems/:code" element={<LoreSystemPage />} />
          <Route path="lore/:id" element={<LoreArticlePage />} />

          <Route path="cargo" element={<CargoPage />} />
          <Route path="telemetry" element={<TelemetryPage />} />
          <Route path="orgs" element={<OrgsPage />} />
          <Route path="notes" element={<NotesPage />} />

          <Route element={<RequireAuth />}>
            <Route path="reputations" element={<ReputationsPage />} />
            <Route path="inventory" element={<InventoryPage />} />
            <Route
              path="inventory/quick-add"
              element={<InventoryQuickAddPage />}
            />
            <Route path="inventory/parcels" element={<InventoryParcelsPage />} />
            <Route path="orgs/:orgId" element={<OrgDetailPage />} />
            <Route path="orgs/:orgId/inventory" element={<OrgInventoryPage />} />
            <Route
              path="orgs/:orgId/events/:eventId"
              element={<OrgEventPage />}
            />
            {/* A personal event, outside any organization. */}
            <Route path="events/:eventId" element={<OrgEventPage />} />
            <Route path="friends" element={<FriendsPage />} />
            <Route path="orders" element={<OrdersPage />} />
            <Route path="orders/:orderId" element={<OrderDetailPage />} />
            <Route path="requests" element={<RequestsPage />} />
            <Route path="requests/:requestId" element={<RequestDetailPage />} />
            <Route path="job-board" element={<JobBoardPage />} />
            <Route path="job-board/:contractId" element={<JobBoardDetailPage />} />
            <Route path="refining" element={<RefiningPage />} />
            <Route path="markers" element={<MarkersPage />} />
            <Route
              path="chat"
              element={<ChatPage />}
            />
          </Route>

          <Route path="settings" element={<SettingsPage />} />
          <Route path="login" element={<LoginPage />} />

          <Route path="*" element={<Navigate to="/home" replace />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
