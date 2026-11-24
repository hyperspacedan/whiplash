import { NewBoardButton } from "../../../components/landing/NewBoardButton";

export default function BoardNotFound() {
  return (
    <main className="flex flex-1 items-center justify-center bg-canvas px-6">
      <div className="max-w-md text-center">
        <h1 className="text-3xl font-semibold tracking-tight text-foreground">Board not found</h1>
        <p className="mt-3 text-muted">That link isn&apos;t a valid board address. Start a new one instead.</p>
        <div className="mt-8 flex justify-center">
          <NewBoardButton />
        </div>
      </div>
    </main>
  );
}
