import { ChangeDetectionStrategy, Component } from "@angular/core";
import { RouterOutlet } from "@angular/router";
import { WebMCPService } from "./services/webmcp.service";

@Component({
  selector: "app-root",
  standalone: true,
  imports: [RouterOutlet],
  template: "<router-outlet></router-outlet>",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppComponent {
  constructor(private webMCP: WebMCPService) {
    console.log("App initialized with WebMCP");
  }
}
