import { expect, test } from "vitest";
import { render } from "@testing-library/react";
import { CATEGORIES } from "@shelvx/shared";
import { CategoryIcon } from "./CategoryIcon";

test.each(CATEGORIES)("%s has its own decorative icon", (category) => {
  const { container } = render(<CategoryIcon category={category} />);
  const svg = container.querySelector("svg")!;
  expect(svg).toHaveAttribute("aria-hidden", "true");
  expect(container.firstElementChild).toHaveAttribute("data-icon", category);
});

test("an unknown category falls back to the 'other' icon", () => {
  const { container } = render(<CategoryIcon category="spaceship" />);
  expect(container.firstElementChild).toHaveAttribute("data-icon", "other");
});
