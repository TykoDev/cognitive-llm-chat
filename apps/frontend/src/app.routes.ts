import { Routes } from "@angular/router";
import { MainLayoutComponent } from "./components/layout/main-layout.component";
import { OnboardingComponent } from "./components/onboarding/onboarding.component";
import { onboardingGuard } from "./guards/onboarding.guard";

export const routes: Routes = [
  {
    path: "",
    component: MainLayoutComponent,
    canActivate: [onboardingGuard],
  },
  {
    path: "onboarding",
    component: OnboardingComponent,
  },
  {
    path: "agents",
    loadComponent: () =>
      import("./components/agent-dashboard/agent-dashboard.component").then(
        (m) => m.AgentDashboardComponent
      ),
    canActivate: [onboardingGuard],
  },
  {
    path: "workflows",
    loadComponent: () =>
      import("./components/workflows-editor/workflows-editor.component").then(
        (m) => m.WorkflowsEditorComponent
      ),
    canActivate: [onboardingGuard],
  },
  {
    path: "**",
    redirectTo: "",
  },
];
