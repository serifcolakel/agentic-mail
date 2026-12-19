import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

function Hello({ name }: { name: string }) {
  return <span>Hello, {name}</span>;
}

describe("test harness", () => {
  it("renders React components with Testing Library", () => {
    render(<Hello name="VeloxMail" />);
    expect(screen.getByText("Hello, VeloxMail")).toBeInTheDocument();
  });
});
