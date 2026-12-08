import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MeetingDetectionSettings } from "./MeetingDetectionSettings";
import { useConfigStore } from "../stores/configStore";
import { useScenarioStore } from "../stores/scenarioStore";
import type { AIScenario, ScenarioTemplate } from "../lib/types";

/** The detection options are folded under "Options": open them (they may stay open from a test before). */
function openOptions() {
  const button = screen.getByRole("button", { name: /Options/ });
  if (button.getAttribute("aria-expanded") !== "true") fireEvent.click(button);
}

function startingAs(default_scenario: AIScenario) {
  const { meetingDetection } = useConfigStore.getState();
  useConfigStore.setState({ meetingDetection: { ...meetingDetection, enabled: true, default_scenario } });
}

beforeEach(() => {
  useScenarioStore.setState({
    customScenarios: [{ id: "custom_1", name: "Board review", is_custom: true } as ScenarioTemplate],
  });
});

afterEach(() => {
  cleanup();
  startingAs("team_meeting");
  useScenarioStore.setState({ customScenarios: [], activeScenarioId: "team_meeting" });
});

describe("MeetingDetectionSettings' Start as", () => {
  // A detected call starts as the active scenario, chosen in one place (AI Actions > Scenarios).
  it("shows the active scenario, a custom one included", () => {
    startingAs("team_meeting");
    useScenarioStore.setState({ activeScenarioId: "custom_1" });
    render(<MeetingDetectionSettings />);
    openOptions();
    expect(screen.getByText("Board review (active scenario)")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Start as" })).toBeNull();
  });

  it("shows Team Meeting when the active scenario was deleted", () => {
    startingAs("team_meeting");
    useScenarioStore.setState({ activeScenarioId: "custom_deleted" });
    render(<MeetingDetectionSettings />);
    openOptions();
    expect(screen.getByText("Team Meeting (active scenario)")).toBeInTheDocument();
  });

  it("a detected call starts as the scenario made active", async () => {
    startingAs("team_meeting");
    useScenarioStore.getState().setActiveScenario("custom_1");
    await vi.waitFor(() => expect(useConfigStore.getState().meetingDetection.default_scenario).toBe("custom_1"));
  });
});
