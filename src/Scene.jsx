export default function Scene() {
  const h = new Date().getHours();
  const hello = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  return (
    <header>
      <h1>{hello}!</h1>
      <p>What are we listening to today?</p>
    </header>
  );
}