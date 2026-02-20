// @ts-check
import eslint from "@eslint/js";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";
import angular from "angular-eslint";

export default defineConfig([
  {
    files: ["**/*.ts"],
    extends: [
      eslint.configs.recommended,
      tseslint.configs.recommended,
      tseslint.configs.stylistic,
      angular.configs.tsRecommended,
    ],
    processor: angular.processInlineTemplates,
    rules: {
      "@angular-eslint/directive-selector": [
        "error",
        {
          type: "attribute",
          prefix: "app",
          style: "camelCase",
        },
      ],
      "@angular-eslint/component-selector": [
        "error",
        {
          type: "element",
          prefix: "app",
          style: "kebab-case",
        },
      ],
      // Current codebase intentionally uses constructor DI in several services.
      "@angular-eslint/prefer-inject": "off",
      // Style preference; does not affect safety/runtime behavior.
      "@typescript-eslint/consistent-generic-constructors": "off",
    },
  },
  {
    files: ["**/*.html"],
    extends: [
      angular.configs.templateRecommended,
      angular.configs.templateAccessibility,
    ],
    rules: {
      // Allow click handlers on container divs for stopPropagation pattern
      "@angular-eslint/template/click-events-have-key-events": "off",
      "@angular-eslint/template/interactive-supports-focus": "off",
      // Allow labels used as visual text (not form-associated)
      "@angular-eslint/template/label-has-associated-control": "off",
      // Existing templates intentionally mix *ngIf/*ngFor with @if/@for.
      "@angular-eslint/template/prefer-control-flow": "off",
    },
  },
]);
