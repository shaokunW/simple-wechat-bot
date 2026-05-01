#!/usr/bin/env node

import chalk from "chalk";
import { Command } from "commander";

const program = new Command();

program
  .name("botwx")
  .description("A minimal TypeScript CLI")
  .version("0.1.0")
  .action(() => {
    console.log(chalk.green("hello world"));
  });

program.parse();
