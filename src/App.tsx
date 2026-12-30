import { MotionConfig } from 'framer-motion';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { DashboardLayout } from './components/layouts/DashboardLayout';
import { PublicLayout } from './components/layouts/PublicLayout';
import { RouteSeoManager } from './components/seo/RouteSeoManager';
import { ThemeProvider } from './context/ThemeContext';
import { TrackingProvider } from './context/TrackingContext';
import { NotFoundPage } from './pages/NotFoundPage';
import { LoginPage } from './pages/auth/LoginPage';
import { RegisterPage } from './pages/auth/RegisterPage';
import { DashboardComparePage } from './pages/dashboard/DashboardComparePage';
import { DashboardGrowthPage } from './pages/dashboard/DashboardGrowthPage';
import { DashboardInstagramPage } from './pages/dashboard/DashboardInstagramPage';
import { DashboardOverviewPage } from './pages/dashboard/DashboardOverviewPage';
import { DashboardReelDetailPage } from './pages/dashboard/DashboardReelDetailPage';
import { DashboardReelsPage } from './pages/dashboard/DashboardReelsPage';
import { DashboardReportsPage } from './pages/dashboard/DashboardReportsPage';
import { DashboardSettingsPage } from './pages/dashboard/DashboardSettingsPage';
import { DashboardVideoDetailPage } from './pages/dashboard/DashboardVideoDetailPage';
import { DashboardVideosPage } from './pages/dashboard/DashboardVideosPage';
import { DashboardYouTubeDailyPage } from './pages/dashboard/DashboardYouTubeDailyPage';
import { DashboardYouTubePage } from './pages/dashboard/DashboardYouTubePage';
import { AboutPage } from './pages/public/AboutPage';
import { BlogPage } from './pages/public/BlogPage';
import { ContactPage } from './pages/public/ContactPage';
import { FeaturesPage } from './pages/public/FeaturesPage';
import { HomePage } from './pages/public/HomePage';
import { InstagramAnalyticsPage } from './pages/public/InstagramAnalyticsPage';
import { PrivacyPolicyPage } from './pages/public/PrivacyPolicyPage';
import { TermsOfServicePage } from './pages/public/TermsOfServicePage';
import { YouTubeAnalyticsPage } from './pages/public/YouTubeAnalyticsPage';

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
    <ThemeProvider>
      <TrackingProvider>
        <BrowserRouter>
          <RouteSeoManager />
        <Routes>
          {/* Public marketing routes */}
          <Route
            path="/"
            element={
              <PublicLayout>
                <HomePage />
              </PublicLayout>
            }
          />
          <Route
            path="/features"
            element={
              <PublicLayout>
                <FeaturesPage />
              </PublicLayout>
            }
          />
          <Route
            path="/youtube-analytics"
            element={
              <PublicLayout>
                <YouTubeAnalyticsPage />
              </PublicLayout>
            }
          />
          <Route
            path="/instagram-analytics"
            element={
              <PublicLayout>
                <InstagramAnalyticsPage />
              </PublicLayout>
            }
          />
          <Route
            path="/blog"
            element={
              <PublicLayout>
                <BlogPage />
              </PublicLayout>
            }
          />
          <Route
            path="/about"
            element={
              <PublicLayout>
                <AboutPage />
              </PublicLayout>
            }
          />
          <Route
            path="/contact"
            element={
              <PublicLayout>
                <ContactPage />
              </PublicLayout>
            }
          />
          <Route
            path="/privacy"
            element={
              <PublicLayout>
                <PrivacyPolicyPage />
              </PublicLayout>
            }
          />
          <Route
            path="/terms"
            element={
              <PublicLayout>
                <TermsOfServicePage />
              </PublicLayout>
            }
          />

          {/* Auth layout routes (noindex) */}
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />

          {/* Private dashboard routes (noindex) */}
          <Route
            path="/app"
            element={
              <DashboardLayout>
                <DashboardOverviewPage />
              </DashboardLayout>
            }
          />
          <Route
            path="/app/youtube"
            element={
              <DashboardLayout>
                <DashboardYouTubePage />
              </DashboardLayout>
            }
          />
          <Route
            path="/app/youtube/daily"
            element={
              <DashboardLayout>
                <DashboardYouTubeDailyPage />
              </DashboardLayout>
            }
          />
          <Route
            path="/app/instagram"
            element={
              <DashboardLayout>
                <DashboardInstagramPage />
              </DashboardLayout>
            }
          />
          <Route
            path="/app/videos"
            element={
              <DashboardLayout>
                <DashboardVideosPage />
              </DashboardLayout>
            }
          />
          <Route
            path="/app/videos/:videoId"
            element={
              <DashboardLayout>
                <DashboardVideoDetailPage />
              </DashboardLayout>
            }
          />
          <Route
            path="/app/reels"
            element={
              <DashboardLayout>
                <DashboardReelsPage />
              </DashboardLayout>
            }
          />
          <Route
            path="/app/reels/:reelId"
            element={
              <DashboardLayout>
                <DashboardReelDetailPage />
              </DashboardLayout>
            }
          />
          <Route
            path="/app/reports"
            element={
              <DashboardLayout>
                <DashboardReportsPage />
              </DashboardLayout>
            }
          />
          <Route
            path="/app/growth"
            element={
              <DashboardLayout>
                <DashboardGrowthPage />
              </DashboardLayout>
            }
          />
          <Route
            path="/app/compare"
            element={
              <DashboardLayout>
                <DashboardComparePage />
              </DashboardLayout>
            }
          />
          <Route
            path="/app/settings"
            element={
              <DashboardLayout>
                <DashboardSettingsPage />
              </DashboardLayout>
            }
          />

          {/* Fallback */}
          <Route
            path="*"
            element={
              <PublicLayout>
                <NotFoundPage />
              </PublicLayout>
            }
          />
        </Routes>
      </BrowserRouter>
      </TrackingProvider>
    </ThemeProvider>
    </MotionConfig>
  );
}
