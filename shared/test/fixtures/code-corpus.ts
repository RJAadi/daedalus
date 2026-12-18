/**
 * Code corpus for testing byte-exact round-tripping through ProseMirror schema.
 * Each string must survive Node.fromJSON(schema, ...).toJSON() unchanged.
 */

export const CODE_CORPUS = [
  // Tab-indented Go
  `package main

import "fmt"

func main() {
	if true {
		fmt.Println("hello")
	}
}`,

  // Mixed tabs/spaces Makefile
  `.PHONY: all clean
all:
	@echo "Building..."
        gcc -o app main.c
clean:
	rm -f app`,

  // Python with trailing spaces on 3 lines (1, 2, 3 spaces)
  `def hello(): 
    print("world")  
    return True   `,

  // YAML with 2-space nesting
  `version: '3.8'
services:
  web:
    image: nginx:latest
    ports:
      - "80:80"
    environment:
      DEBUG: "true"`,

  // JSON policy with 4-space indent
  `{
    "Version": "2012-10-17",
    "Statement": [
        {
            "Effect": "Allow",
            "Action": "s3:GetObject",
            "Resource": "arn:aws:s3:::bucket/*"
        }
    ]
}`,

  // 500-column line
  'x'.repeat(500),

  // Text with NBSP, zero-width space, emoji and RTL word
  `Hello World​Test 🎉 مرحبا end`,

  // Leading and trailing blank lines
  `

function test() {
  return 42;
}

`,

  // A lone tab
  '\t',

  // Backslash-continued curl command
  `curl -X POST https://api.example.com/data \\
  -H "Content-Type: application/json" \\
  -d '{"key": "value"}' \\
  --retry 3`,

  // Quote mixes
  `const a = 'single';
const b = "double";
const c = \`template\`;
const d = "it's";
const e = '"quoted"';`,
];
