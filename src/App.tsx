import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { LoadingState } from "@/components/ui";
import AppLayout from "@/components/layout/app-layout";
import RequireAuth from "@/components/layout/require-auth";
import BlueprintsPage from "@/pages/blueprints-page";
import TelemetryPage from "@/pages/telemetry-page";
import BlueprintDetailPage from "@/pages/blueprint-detail-page";
import ItemsPage from "@/pages/items-page";
import ItemDetailPage from "@/pages/item-detail-page";
import PlacesPage from "@/pages/places-page";
import PlaceDetailPage from "@/pages/place-detail-page";
import MarkersPage from "@/pages/markers-page";
import FactionsPage from "@/pages/factions-page";
import LorePage from "@/pages/lore-page";
import LoreArticlePage from "@/pages/lore-article-page";
import LoreSystemPage from "@/pages/lore-system-page";
import MissionsPage from "@/pages/missions-page";
import MissionDetailPage from "@/pages/mission-detail-page";
import ReputationsPage from "@/pages/reputations-page";
import InventoryPage from "@/pages/inventory-page";
import InventoryQuickAddPage from "@/pages/inventory-quick-add-page";
import InventoryParcelsPage from "@/pages/inventory-parcels-page";
import OrgsPage from "@/pages/orgs-page";
import OrgInventoryPage from "@/pages/org-inventory-page";
import OrgDetailPage from "@/pages/org-detail-page";
import OrgEventPage from "@/pages/org-event-page";
import FriendsPage from "@/pages/friends-page";
import OrdersPage from "@/pages/orders-page";
import OrderDetailPage from "@/pages/order-detail-page";
import RequestDetailPage from "@/pages/request-detail-page";
import RequestsPage from "@/pages/requests-page";
import JobBoardPage from "@/pages/job-board-page";
import JobBoardDetailPage from "@/pages/job-board-detail-page";
import RefiningPage from "@/pages/refining-page";
import SettingsPage from "@/pages/settings-page";
import HomePage from "@/pages/home-page";
import LoginPage from "@/pages/login-page";
import OverlayPage from "@/pages/overlay-page";
import CapturePage from "@/pages/capture-page";
// Loaded on first visit: the rich text editor weighs more than the rest of
// the app put together, and most sessions never open this screen.
const NotesPage = lazy(() => import("@/pages/notes-page"));
import NotesOverlayPage from "@/pages/notes-overlay-page";
import NotificationsOverlayPage from "@/pages/notifications-overlay-page";
import CargoPage from "@/pages/cargo-page";
import CargoOverlayPage from "@/pages/cargo-overlay-page";
import SquadOverlayPage from "@/pages/squad-overlay-page";
import PlanOverlayPage from "@/pages/plan-overlay-page";
import MapOverlayPage from "@/pages/map-overlay-page";
import NpsOverlayPage from "@/pages/nps-overlay-page";
import RadarOverlayPage from "@/pages/radar-overlay-page";
import HaloOverlayPage from "@/pages/halo-overlay-page";
import JobsOverlayPage from "@/pages/jobs-overlay-page";
import RadialOverlayPage from "@/pages/radial-overlay-page";
// Loaded on first visit too: the AI SDK and the Markdown renderer are only
// needed by the chat, in the main window and over the game.
const ChatPage = lazy(() => import("@/pages/chat-page"));
const ChatOverlayPage = lazy(() => import("@/pages/chat-overlay-page"));

export default function App() {
  return (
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
      <Route
        path="chat-overlay"
        element={
          <Suspense fallback={null}>
            <ChatOverlayPage />
          </Suspense>
        }
      />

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
        <Route
          path="notes"
          element={
            <Suspense fallback={<LoadingState />}>
              <NotesPage />
            </Suspense>
          }
        />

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
            element={
              <Suspense fallback={<LoadingState />}>
                <ChatPage />
              </Suspense>
            }
          />
        </Route>

        <Route path="settings" element={<SettingsPage />} />
        <Route path="login" element={<LoginPage />} />

        <Route path="*" element={<Navigate to="/home" replace />} />
      </Route>
    </Routes>
  );
}
