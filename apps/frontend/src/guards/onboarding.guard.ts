import { inject } from "@angular/core";
import { Router, type CanActivateFn } from "@angular/router";
import { UserService } from "../services/user.service";

export const onboardingGuard: CanActivateFn = async () => {
  const userService = inject(UserService);
  const router = inject(Router);

  // Check if system has a registered user
  const isOnboarded = await userService.checkOnboardingStatus();

  if (!isOnboarded) {
    // No user registered — redirect to onboarding
    return router.parseUrl("/onboarding");
  }

  // User exists — ensure session is valid
  const user = await userService.loadUser();
  if (!user) {
    return router.parseUrl("/onboarding");
  }

  return true;
};
